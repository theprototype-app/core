// @ts-ignore - no bundled three type declarations (project-wide)
import * as THREE from 'three';
import { get } from 'svelte/store';
import { globalScene, selectedObjects } from '../../stores/sceneStore';
import { registerBatchPass } from '../lod';

// sprites-one-draw (card F): SPRITES THAT SHARE ONE SHEET ARE ONE DRAW.
//
// Before this every sprite was its own mesh with its own copy of the sheet texture, so a crowd of
// 100 walkers was 100 calls (200 in a headset, one per eye) — over the Quest budget of 150 on its
// own. This pass is the kit-instancing shape (kitInstancing.js) for sprites: inside each render
// call (lod.js's bracket, after the level swaps and the kit pass) it groups the sprites that will
// look the same apart from their pose, frame and tint, hides them for that call, and shows one
// scene-root InstancedMesh per group. On the way out the members come back, so picking, the gizmo,
// physics, undo, peers and every serializer only ever see the ordinary sprite meshes: NOTHING
// here replicates or saves.
//
// PER INSTANCE: the world matrix (times the frame's plane size, the holder draws a unit quad; a
// facing image card turned to the camera here, as its onBeforeRender would), the frame's uv
// offset/repeat (`spriteUv`, the exact numbers the reconcile put on the member's own map, so flips
// and animation are the member's), and the tint (instance colour = the member's material colour).
//
// ONE GROUP = the same sheet (the map's data URL, else its image source), the same material state
// that changes pixels (type, side, blending, opacity, alpha test, depth flags, fog, tone mapping),
// the same render order and the same 2D layer (so the layer order between groups is three's usual
// sort), and the same shadow receive flag. Inside a transparent group the instances are sorted back
// to front for the camera of that call.
//
// THE OLD PATH stays for a sprite that needs it: a selected one (the outline and gizmo draw the mesh
// itself), one that casts a shadow (the shadow depth pass would not read the per-instance frame),
// a lit or otherwise mapped material (only MeshBasicMaterial with just a colour map batches), a
// material array, a custom render hook, a group render order, one that is off screen (three culls
// it itself, at no cost), and any group of one.

/** groups smaller than this draw as themselves */
const MIN_BATCH = 2;
/** a group unused for this many passes is disposed */
const IDLE_PASSES = 600;

let enabled = true;
/** For suites + the perf probe: turn the batching off (old path) or on. LOCAL. @param {boolean} on */
export function setSpriteBatching(on) {
	enabled = !!on;
	if (!enabled) clearBatches();
}
export const spriteBatchingEnabled = () => enabled;

/** the live sprite list, owned by spriteRuntime (re-collected on scene change) @type {() => any[]} */
let spritesOf = () => [];
/** uuids of the selected objects @type {Set<string>} */
let selected = new Set();

/**
 * @typedef {{key: string, material: any, holder: any, capacity: number, members: any[], count: number,
 *   idle: number, transparent: boolean}} Batch
 */
/** @type {Map<string, Batch>} */
const batches = new Map();
/** members hidden in the current call @type {any[]} */
const hidden = [];
/** holders shown in the current call @type {any[]} */
const shown = [];
/** sheet identity -> small id (a data URL is long; its hash is cached by the engine) @type {Map<string, number>} */
const sheetIds = new Map();
/** @type {any} */
let holderRoot = null;
const stats = { batches: 0, members: 0, fallback: 0, passes: 0 };
let statsAt = 0;

// allocation-free temporaries
const frustum = new THREE.Frustum();
const viewProjection = new THREE.Matrix4();
const sphere = new THREE.Sphere();
const camPos = new THREE.Vector3();
const camDir = new THREE.Vector3();
const pos = new THREE.Vector3();
const quat = new THREE.Quaternion();
const scl = new THREE.Vector3();
const camQuat = new THREE.Quaternion();
const camScl = new THREE.Vector3();
const yAxis = new THREE.Vector3(0, 1, 0);
const m4 = new THREE.Matrix4();
const sizeM = new THREE.Matrix4();
/** @type {number[]} */
const depths = [];
/** @type {number[]} */
const order = [];

function holderParent() {
	const scene = get(globalScene);
	if (!scene) return null;
	if (holderRoot && holderRoot.parent === scene) return holderRoot;
	holderRoot = scene.getObjectByName('sprite-batch-root');
	if (!holderRoot) {
		holderRoot = new THREE.Group();
		holderRoot.name = 'sprite-batch-root';
		holderRoot.matrixAutoUpdate = false;
		holderRoot.userData.local = true;
		scene.add(holderRoot);
	}
	return holderRoot;
}

/** the shared material of a group: the member's, its map uv read per instance @param {any} source */
function batchMaterial(source) {
	const material = source.clone();
	// a section cut's planes: the SAME array (clone copies it), so the batch follows the cut as it moves
	if (source.clippingPlanes?.sectionCut) material.clippingPlanes = source.clippingPlanes;
	material.color.set(0xffffff); // the tint is the instance colour
	material.forceSinglePass = true;
	material.onBeforeCompile = (/** @type {any} */ shader) => {
		shader.vertexShader = shader.vertexShader
			.replace('#include <common>', '#include <common>\nattribute vec4 spriteUv;')
			.replace('#include <uv_vertex>', '#include <uv_vertex>\n#ifdef USE_MAP\n\tvMapUv = uv * spriteUv.zw + spriteUv.xy;\n#endif');
	};
	material.customProgramCacheKey = () => 'sprite-batch';
	material.name = 'sprite-batch';
	return material;
}

/** an InstancedMesh big enough for `n` @param {Batch} batch @param {number} n */
function ensureHolder(batch, n) {
	if (batch.holder && batch.capacity >= n) return batch.holder;
	const parent = holderParent();
	if (!parent) return null;
	if (batch.holder) {
		parent.remove(batch.holder);
		batch.holder.geometry.dispose();
		batch.holder.dispose?.();
	}
	let capacity = 8;
	while (capacity < n) capacity *= 2;
	const plane = new THREE.PlaneGeometry(1, 1);
	plane.setAttribute('spriteUv', new THREE.InstancedBufferAttribute(new Float32Array(capacity * 4), 4));
	const holder = new THREE.InstancedMesh(plane, batch.material, capacity);
	holder.name = 'sprite-batch';
	holder.matrixAutoUpdate = false;
	holder.visible = false;
	holder.count = 0;
	holder.raycast = () => {}; // never a pick target: the members are
	holder.userData.local = true;
	holder.castShadow = false;
	holder.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 3).fill(1), 3);
	parent.add(holder);
	batch.holder = holder;
	batch.capacity = capacity;
	return holder;
}

/** is every ancestor shown (the member and its parents up to the scene) @param {any} mesh */
function shown3d(mesh) {
	for (let node = mesh; node; node = node.parent) if (!node.visible) return false;
	return true;
}

/** is the sprite or a group holding it selected (the outline draws the meshes themselves) @param {any} mesh */
function selectedUp(mesh) {
	for (let node = mesh; node; node = node.parent) if (selected.has(node.uuid)) return true;
	return false;
}

/** the first 2D layer above the sprite ('' = none), or null when a group render order applies
 * (three sorts a group's children by its order first: a root holder cannot keep that) @param {any} mesh */
function layerOf(mesh) {
	let layer = '';
	for (let node = mesh.parent; node; node = node.parent) {
		if (node.isGroup && node.renderOrder) return null;
		if (!layer && node.userData?.layer2d) layer = node.uuid;
	}
	return layer;
}

/** the plane size the reconcile gave the sprite (applyPlane's key "w x h"), null = not sized yet
 * @type {WeakMap<any, number[] | null>} */
const sizeCache = new WeakMap();
/** @param {any} geometry */
function planeOf(geometry) {
	let size = sizeCache.get(geometry);
	if (size === undefined) {
		const key = geometry?.userData?.sprite2d;
		const [w, h] = typeof key === 'string' ? key.split('x').map(Number) : [NaN, NaN];
		size = w > 0 && h > 0 ? [w, h] : null;
		sizeCache.set(geometry, size);
	}
	return size;
}

/** the group key of a sprite this call, null = the old path @param {any} mesh @param {any} camera */
function keyOf(mesh, camera) {
	const material = mesh.material;
	if (!material || Array.isArray(material) || !material.isMeshBasicMaterial || !material.visible) return null;
	const map = material.map;
	if (!map?.image || map.rotation !== 0 || material.alphaMap || material.aoMap || material.envMap || material.lightMap || material.specularMap) return null;
	// a section cut's shared planes (sectionCuts.js) do not stop a batch: its holder is clipped the same way
	if ((material.clippingPlanes?.length && !material.clippingPlanes.sectionCut) || material.vertexColors || material.wireframe || material.onBeforeCompile !== THREE.Material.prototype.onBeforeCompile) return null;
	if (mesh.castShadow || mesh.isSkinnedMesh || mesh.morphTargetInfluences?.length) return null;
	// a custom draw hook (a facing image card's is re-done here)
	if (mesh.onBeforeRender !== THREE.Object3D.prototype.onBeforeRender && !mesh.userData?.imageCard) return null;
	if ((mesh.layers.mask & camera.layers.mask) === 0) return null;
	if (!planeOf(mesh.geometry)) return null;
	const layer = layerOf(mesh);
	if (layer === null) return null;
	const sheet = material.userData?.mapDataUrl ?? map.source?.uuid ?? map.uuid;
	let id = sheetIds.get(sheet);
	if (id === undefined) sheetIds.set(sheet, (id = sheetIds.size + 1));
	return (
		id +
		'|' + material.side + '|' + material.transparent + '|' + material.opacity + '|' + material.alphaTest + '|' + material.blending +
		'|' + material.depthWrite + '|' + material.depthTest + '|' + material.fog + '|' + material.toneMapped + '|' + material.premultipliedAlpha +
		'|' + map.magFilter + '|' + map.minFilter +
		'|' + mesh.renderOrder + '|' + mesh.receiveShadow + '|' + layer
	);
}

/** @param {string} key @param {any} material */
function batchFor(key, material) {
	let batch = batches.get(key);
	if (!batch) {
		batch = { key, material: batchMaterial(material), holder: null, capacity: 0, members: [], count: 0, idle: 0, transparent: !!material.transparent };
		batches.set(key, batch);
	}
	return batch;
}

/** the instance matrix of one member: its world pose (turned to the camera for a facing card)
 * times the frame's plane size @param {any} mesh @param {any} camera @param {Float32Array} array @param {number} o */
function writeMatrix(mesh, camera, array, o) {
	const size = /** @type {number[]} */ (planeOf(mesh.geometry));
	const facing = mesh.userData?.imageCard?.facing;
	if (facing === 'camera' || facing === 'camera-y') {
		mesh.matrixWorld.decompose(pos, quat, scl);
		if (facing === 'camera-y') quat.setFromAxisAngle(yAxis, Math.atan2(camPos.x - pos.x, camPos.z - pos.z));
		else quat.copy(camQuat); // the camera's turn (before() decomposed it)
		m4.compose(pos, quat, scl);
	} else m4.copy(mesh.matrixWorld);
	sizeM.makeScale(size[0], size[1], 1);
	m4.multiply(sizeM);
	const e = m4.elements;
	let changed = false;
	for (let k = 0; k < 16; k++) {
		if (array[o + k] !== e[k]) {
			array[o + k] = e[k];
			changed = true;
		}
	}
	return changed;
}

/** lod.js calls this inside every render call, after the level swaps. @param {any} camera */
function before(camera) {
	if (!enabled) return;
	const sprites = spritesOf();
	if (sprites.length < MIN_BATCH) return;
	stats.passes++;
	for (const batch of batches.values()) batch.count = 0;
	viewProjection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
	frustum.setFromProjectionMatrix(viewProjection);
	camera.matrixWorld.decompose(camPos, camQuat, camScl);
	camDir.set(0, 0, -1).applyQuaternion(camQuat);
	let fallback = 0;
	// 1 group this call's sprites
	for (let i = 0; i < sprites.length; i++) {
		const mesh = sprites[i];
		if (!mesh.parent || !shown3d(mesh)) continue;
		if (selected.size && selectedUp(mesh)) {
			fallback++;
			continue;
		}
		const key = keyOf(mesh, camera);
		if (key === null) {
			fallback++;
			continue;
		}
		if (mesh.frustumCulled !== false) {
			const geometry = mesh.geometry;
			if (!geometry.boundingSphere) geometry.computeBoundingSphere();
			if (!frustum.intersectsSphere(sphere.copy(geometry.boundingSphere).applyMatrix4(mesh.matrixWorld))) continue;
		}
		const batch = batchFor(key, mesh.material);
		if (batch.members.length <= batch.count) batch.members.push(mesh);
		else batch.members[batch.count] = mesh;
		batch.count++;
	}
	// 2 draw every group of two or more as one instanced call; the rest draw as themselves
	let drawn = 0;
	let members = 0;
	for (const [key, batch] of batches) {
		const n = batch.count;
		if (n < MIN_BATCH) {
			if (n === 0 && ++batch.idle > IDLE_PASSES) disposeBatch(key, batch);
			else fallback += n;
			continue;
		}
		batch.idle = 0;
		const holder = ensureHolder(batch, n);
		if (!holder) continue;
		// back to front inside a transparent group (a soft edge blends over what is behind it)
		order.length = n;
		for (let i = 0; i < n; i++) order[i] = i;
		if (batch.transparent) {
			for (let i = 0; i < n; i++) {
				const e = batch.members[i].matrixWorld.elements;
				depths[i] = (e[12] - camPos.x) * camDir.x + (e[13] - camPos.y) * camDir.y + (e[14] - camPos.z) * camDir.z;
			}
			order.sort((a, b) => depths[b] - depths[a]);
		}
		const first = batch.members[0].material;
		if (batch.material.map !== first.map) {
			batch.material.map = first.map; // every member's map is the same sheet; a member's own goes when it does
		}
		const mats = holder.instanceMatrix.array;
		const uvAttr = holder.geometry.attributes.spriteUv;
		const uvs = uvAttr.array;
		const colors = holder.instanceColor.array;
		let moved = n !== holder.count;
		let uvChanged = moved;
		let tinted = moved;
		for (let j = 0; j < n; j++) {
			const mesh = batch.members[order[j]];
			if (writeMatrix(mesh, camera, mats, j * 16)) moved = true;
			const map = mesh.material.map;
			const u = j * 4;
			if (uvs[u] !== map.offset.x || uvs[u + 1] !== map.offset.y || uvs[u + 2] !== map.repeat.x || uvs[u + 3] !== map.repeat.y) {
				uvs[u] = map.offset.x;
				uvs[u + 1] = map.offset.y;
				uvs[u + 2] = map.repeat.x;
				uvs[u + 3] = map.repeat.y;
				uvChanged = true;
			}
			const c = mesh.material.color;
			const k = j * 3;
			if (colors[k] !== c.r || colors[k + 1] !== c.g || colors[k + 2] !== c.b) {
				colors[k] = c.r;
				colors[k + 1] = c.g;
				colors[k + 2] = c.b;
				tinted = true;
			}
			mesh.visible = false;
			hidden.push(mesh);
		}
		holder.count = n;
		holder.renderOrder = batch.members[0].renderOrder;
		holder.receiveShadow = batch.members[0].receiveShadow;
		if (moved) {
			holder.instanceMatrix.needsUpdate = true;
			holder.computeBoundingSphere();
		}
		if (uvChanged) uvAttr.needsUpdate = true;
		if (tinted) holder.instanceColor.needsUpdate = true;
		holder.visible = true;
		shown.push(holder);
		drawn++;
		members += n;
	}
	// a frame is several render calls: report the heaviest of the last quarter second
	const t = performance.now();
	if (members >= stats.members || t - statsAt > 250) {
		stats.batches = drawn;
		stats.members = members;
		stats.fallback = fallback;
		statsAt = t;
	}
}

/** lod.js calls this when the render call is over (and defensively before the next one). */
function after() {
	for (let i = 0; i < hidden.length; i++) hidden[i].visible = true;
	hidden.length = 0;
	for (let i = 0; i < shown.length; i++) shown[i].visible = false;
	shown.length = 0;
}

/** @param {string} key @param {Batch} batch */
function disposeBatch(key, batch) {
	if (batch.holder) {
		batch.holder.parent?.remove(batch.holder);
		batch.holder.geometry.dispose();
		batch.holder.dispose?.();
	}
	batch.material.map = null; // a member's texture: never disposed here
	batch.material.dispose();
	batches.delete(key);
}

function clearBatches() {
	after();
	for (const [key, batch] of [...batches]) disposeBatch(key, batch);
	sheetIds.clear();
	stats.batches = 0;
	stats.members = 0;
	stats.fallback = 0;
}

/** For suites + the perf probe: what the last heavy call drew. */
export function spriteBatchStats() {
	return { enabled, ...stats, groups: batches.size };
}

let started = false;
/** Register the pass (spriteRuntime, on its first tick). Idempotent. @param {() => any[]} list */
export function startSpriteBatch(list) {
	spritesOf = list;
	if (started) return;
	started = true;
	registerBatchPass({ before, after }, 'sprites');
	selectedObjects.subscribe((/** @type {any} */ uuids) => {
		selected = new Set(Array.isArray(uuids) ? uuids.map((/** @type {any} */ x) => (typeof x === 'string' ? x : x?.uuid)).filter(Boolean) : []);
	});
}
