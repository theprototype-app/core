// BUILD IN: the look a loading scene has (placeholders.js' hologram), on demand. Loaded by flowRuntime the
// first time a scene holds a Build In node; boot never sees it.
//
// THE SCENE IS NEVER CHANGED. Like kit instancing, the real meshes are taken out of the picture inside each
// render call (their layer mask, so a light under a mesh stays lit) and put back when the call ends: a save, an
// export, a peer, the physics and undo only ever meet the untouched objects, and there is nothing to restore
// when a build stops for any reason. The blocks are ONE instanced draw at the scene root.
//
// STATELESS: a build is a function of its trigger's shared stamp and the flow clock, so a peer who joins in the
// middle draws the same moment and nothing is sent.
import * as THREE from 'three';
import { get } from 'svelte/store';
import { isLocked } from '../stores/sceneStore';
import { reducedMotion } from './motion';
import { registerBatchPass } from './lod';
import { captureHeld } from './captureHold.js';
import { makeModernMaterial } from './placeholders';
import { planPieces, pieceFill, buildSeconds, buildElapsed, unionBox } from './buildInCore.js';

/**
 * @typedef {{ meshes: any[], frame: any, local: THREE.Matrix4, fill: number }} Block
 * @typedef {{ key: string, blocks: Block[], meshes: number, checkedAt: number, elapsed: number }} Build
 */
/** node id -> what it is building now @type {Map<string, Build>} */
const builds = new Map();
/** node id -> when its Preview started (null = at the next tick). Only on this device. @type {Map<string, number | null>} */
const previews = new Map();
/** stamps up to here ended with Play */
let cutoff = -Infinity;
let playing = false;
/** render calls since the last tick: a flow that stopped ticking must not leave blocks standing */
let calls = 0;
const MAX_CALLS = 200;
let dirty = false;
/** objectsGroup, as of the last tick @type {any} */
let group = null;
let warned = false;
/** @type {any} */
let body = null;
/** what this render call took out: mesh, its mask, ... @type {any[]} */
const taken = [];

const _toHost = new THREE.Matrix4();
const _m = new THREE.Matrix4();
const _box = new THREE.Box3();

// ---- the pieces ----------------------------------------------------------------------------

/** the meshes under `node` that are drawn now @param {any} node @param {any[]} [out] @returns {any[]} */
function drawn(node, out = []) {
	if (!node.visible) return out;
	if (node.isMesh || node.isLine || node.isPoints || node.isSprite) out.push(node);
	for (const child of node.children) drawn(child, out);
	return out;
}

/** a mesh's box in the frame whose inverse world matrix is `inverse`, or null @param {any} mesh @param {THREE.Matrix4} inverse */
function meshBox(mesh, inverse) {
	let box;
	if (mesh.isSkinnedMesh || mesh.isInstancedMesh) {
		mesh.computeBoundingBox();
		box = mesh.boundingBox;
	} else {
		if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
		box = mesh.geometry.boundingBox;
	}
	if (!box || box.isEmpty()) return null;
	_box.copy(box).applyMatrix4(_m.multiplyMatrices(inverse, mesh.matrixWorld));
	const out = [..._box.min.toArray(), ..._box.max.toArray()];
	return out.every(Number.isFinite) ? out : null;
}

/** one box over `meshes` in that frame @param {any[]} meshes @param {THREE.Matrix4} inverse */
function boxOf(meshes, inverse) {
	const boxes = /** @type {number[][]} */ (meshes.map((m) => meshBox(m, inverse)).filter(Boolean));
	return boxes.length ? unionBox(boxes) : null;
}

/**
 * The piece tree: a kit piece, a skinned model or a mesh is one piece, a group opens into its members.
 * @param {any} node @param {THREE.Matrix4} inverse @returns {import('./buildInCore.js').PieceNode | null}
 */
function treeOf(node, inverse) {
	if (!node.visible) return null;
	const whole = node.isMesh || node.isLine || node.isPoints || node.isSprite || node.userData?.packRef || node.children.some((/** @type {any} */ c) => c.isBone || c.isSkinnedMesh);
	if (whole) {
		const box = boxOf(drawn(node), inverse);
		return box && { id: node.uuid, box, ref: node };
	}
	const children = /** @type {import('./buildInCore.js').PieceNode[]} */ (node.children.map((/** @type {any} */ c) => treeOf(c, inverse)).filter(Boolean));
	if (children.length < 2) return children[0] ?? null;
	return { id: node.uuid, box: unionBox(children.map((c) => c.box)), children, ref: node };
}

/** @param {any[]} targets @param {any} root objectsGroup: the frame every peer shares @param {string} order @returns {Block[]} */
function blocksOf(targets, root, order) {
	root.updateWorldMatrix(true, true);
	const inverse = root.matrixWorld.clone().invert();
	const roots = /** @type {import('./buildInCore.js').PieceNode[]} */ (targets.map((t) => treeOf(t, inverse)).filter(Boolean));
	return planPieces(roots, order).map(({ parts, box }) => {
		const meshes = parts.flatMap((p) => drawn(p.ref));
		// one object: its own frame, so the block turns with it and follows it. A shared block: the scene's
		const frame = parts.length === 1 ? parts[0].ref : root;
		const b = frame === root ? box : /** @type {number[]} */ (boxOf(meshes, frame.matrixWorld.clone().invert()));
		const local = new THREE.Matrix4().compose(
			new THREE.Vector3((b[0] + b[3]) / 2, (b[1] + b[4]) / 2, (b[2] + b[5]) / 2),
			new THREE.Quaternion(),
			new THREE.Vector3(Math.max(0.01, b[3] - b[0]), Math.max(0.01, b[4] - b[1]), Math.max(0.01, b[5] - b[2]))
		);
		return { meshes, frame, local, fill: 0 };
	});
}

/** is `node` still under `root` @param {any} node @param {any} root */
function under(node, root) {
	for (let n = node; n; n = n.parent) if (n === root) return true;
	return false;
}

// ---- the tick --------------------------------------------------------------------------------

/**
 * Every flow tick, with the graph's Build In nodes.
 * @param {{ list: any[], nodes: any[], time: number, root: any, player: any,
 *   stampOf: (id: string, triggers?: any) => number | null, read: (node: any) => { data: any, uuid: string | null } }} x
 */
export function tickBuildIn(x) {
	calls = 0;
	const { time, root } = x;
	group = root;
	const now = get(isLocked) === true;
	if (playing && !now) cutoff = time; // leaving Play ends what it started
	playing = now;
	if (cutoff > time) cutoff = -Infinity; // the shared clock was set back
	try {
		const replay = x.list.length ? replayTriggers(x) : null;
		const live = new Set();
		for (const node of x.list) {
			if (previews.get(node.id) === null) previews.set(node.id, time);
			const { data, uuid } = x.read(node);
			const seconds = buildSeconds(data);
			const elapsed = elapsedOf(x, node.id, replay, seconds);
			const targets = elapsed < 0 || !root ? [] : data.what === 'scene' ? [...root.children] : [uuid && root.getObjectByProperty('uuid', uuid)].filter(Boolean);
			if (!targets.length) continue;
			live.add(node.id);
			update(node.id, targets, root, String(data.order), elapsed, seconds, data.what === 'scene' ? '' : String(uuid));
		}
		for (const id of builds.keys()) if (!live.has(id)) builds.delete(id);
		for (const id of previews.keys()) if (!live.has(id)) previews.delete(id);
		dirty = true;
		if (builds.size) registerBatchPass(PASS, 'buildin', true); // before the kit batches: they skip a mesh taken out
		else dispose();
	} catch (error) {
		clear(); // a picture must never stop the flow
		if (!warned) console.warn('Build In:', error);
		warned = true;
	}
}

/** @param {Parameters<typeof tickBuildIn>[0]} x @param {string} id @param {any} replay @param {number} seconds */
function elapsedOf(x, id, replay, seconds) {
	const stamp = x.stampOf(id);
	const at = [replay && x.stampOf(id, replay), previews.get(id) ?? null, stamp !== null && stamp > cutoff ? stamp : null];
	for (const s of at) {
		const elapsed = buildElapsed(s ?? null, x.time, seconds);
		if (elapsed >= 0) return elapsed;
	}
	return -1;
}

/** @param {string} id @param {any[]} targets @param {any} root @param {string} order @param {number} elapsed @param {number} seconds @param {string} what */
function update(id, targets, root, order, elapsed, seconds, what) {
	let build = builds.get(id);
	const key = what + '|' + order;
	const same = build && build.key === key && elapsed >= build.elapsed;
	// something was added or removed under it: look once a second, plan again only then (an object that
	// merely moves keeps its place in the order)
	const look = !same || elapsed - (build?.checkedAt ?? 0) >= 1;
	const meshes = look ? targets.reduce((n, t) => n + drawn(t).length, 0) : 0;
	if (!build || !same || (look && meshes !== build.meshes)) {
		build = { key, blocks: blocksOf(targets, root, order), meshes, checkedAt: elapsed, elapsed };
		builds.set(id, build);
	} else if (look) build.checkedAt = elapsed;
	build.elapsed = elapsed;
	const n = build.blocks.length;
	build.blocks.forEach((b, i) => (b.fill = under(b.frame, root) ? pieceFill(i, n, order, elapsed, seconds) : 1));
}

/**
 * The Timeline's own playhead (scrub, preview, a frame-exact export) fires no graph event. This picture is only
 * a picture, so it follows that playhead: a trigger log as if each event it stands past had fired then.
 * @param {Parameters<typeof tickBuildIn>[0]} x
 */
function replayTriggers({ player, nodes, time }) {
	const head = player?.previewEvents?.();
	if (!head) return null;
	const low = (/** @type {any} */ v) => String(v ?? '').trim().toLowerCase();
	/** @type {Record<string, {count: number, lastT: number}>} */
	const triggers = {};
	for (const node of nodes) {
		if (node.type !== 'onseqevent') continue;
		const seq = low(node.data?.sequence);
		if (seq && seq !== low(head.id) && seq !== low(head.name)) continue;
		const want = low(node.data?.event);
		for (const e of head.events) if (!want || want === low(e.name)) triggers[node.id] = { count: 1, lastT: time - e.ago };
	}
	return triggers;
}

/** The node's Preview button: build now, on this device only. @param {string} id */
export function previewBuildIn(id) {
	previews.set(id, null);
}

// ---- the picture -----------------------------------------------------------------------------

function clear() {
	giveBack();
	builds.clear();
	previews.clear();
	dispose();
}

function dispose() {
	if (!body) return;
	body.parent?.remove(body);
	body.geometry.dispose();
	body.material.dispose();
	body.dispose();
	body = null;
}

/** @param {any} host @param {number} n */
function ensureBody(host, n) {
	if (body && body.instanceMatrix.count < n) dispose();
	if (!body) {
		const room = Math.max(32, n);
		const geometry = new THREE.BoxGeometry(1, 1, 1);
		geometry.setAttribute('aInfo', new THREE.InstancedBufferAttribute(new Float32Array(room * 4), 4));
		body = new THREE.InstancedMesh(geometry, makeModernMaterial(), room);
		body.name = 'build-in-blocks';
		body.frustumCulled = false;
		body.raycast = () => {};
		body.renderOrder = 2;
		body.visible = false;
	}
	if (body.parent !== host) host.add(body);
}

/** the blocks of this frame, once per tick (a frame is several render calls) @param {any} host */
function writeBlocks(host) {
	let room = 0;
	let longest = 0;
	for (const build of builds.values()) {
		room += build.blocks.length;
		longest = Math.max(longest, build.elapsed);
	}
	ensureBody(host, room);
	const still = get(reducedMotion);
	body.material.uniforms.uTime.value = still ? 0 : longest;
	const info = body.geometry.attributes.aInfo;
	_toHost.copy(host.matrixWorld).invert();
	let n = 0;
	for (const build of builds.values())
		build.blocks.forEach((b, i) => {
			if (b.fill >= 1) return;
			body.setMatrixAt(n, _m.multiplyMatrices(_toHost, b.frame.matrixWorld).multiply(b.local));
			// reduced motion: no pulse, no scan, no filling. A block, then the object
			info.setXYZW(n, still ? 0 : b.fill, 0, 0, (i * 0.61803) % 6.283);
			n++;
		});
	body.count = n;
	body.updateMatrixWorld(true);
	body.instanceMatrix.needsUpdate = true;
	info.needsUpdate = true;
}

function before() {
	giveBack();
	if (!builds.size || captureHeld()) return; // a saved picture shows the scene, not the effect
	if (++calls > MAX_CALLS) return clear();
	const host = group?.parent; // beside objectsGroup (the rig a VR world grab moves), never in it
	if (!host) return;
	if (dirty) {
		dirty = false;
		writeBlocks(host);
	}
	if (!body) return;
	body.visible = body.count > 0;
	for (const build of builds.values())
		for (const b of build.blocks) {
			if (b.fill >= 1) continue;
			for (const mesh of b.meshes) {
				taken.push(mesh, mesh.layers.mask);
				mesh.layers.mask = 0;
			}
		}
}

/** the end of the render call (also run first by the next one, should a render throw) */
function giveBack() {
	for (let i = taken.length - 2; i >= 0; i -= 2) taken[i].layers.mask = taken[i + 1];
	taken.length = 0;
	if (body) body.visible = false;
}

const PASS = { before, after: giveBack };

/** what is building now (suites, the console) */
export function buildInStats() {
	return {
		builds: [...builds].map(([id, b]) => ({ id, elapsed: b.elapsed, pieces: b.blocks.length, waiting: b.blocks.filter((x) => x.fill < 1).length })),
		blocks: body?.count ?? 0,
		drawCalls: body?.count ? 1 : 0
	};
}
