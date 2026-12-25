// @ts-nocheck: test fixtures read as plain data
// The headless scene the rule tests drive: the app's own modules (stores, undo stack, save, load, wire appliers), a
// recording peer in place of the network, and one picture of everything a person would call "the scene".
import { vi } from 'vitest';
import * as THREE from 'three';
import { createHash } from 'node:crypto';

// a rune file loads here as plain values: nothing in these tests reads a rune reactively
const plain = (v) => v;
globalThis.$state = Object.assign(plain, { raw: plain, snapshot: (v) => structuredClone(v) });
globalThis.$derived = Object.assign(plain, { by: (f) => f() });
globalThis.$effect = Object.assign(() => {}, { root: () => () => {}, pre: () => {} });

vi.doMock('$app/navigation', () => ({ goto() {}, pushState() {}, replaceState() {}, beforeNavigate() {}, afterNavigate() {}, onNavigate() {}, invalidateAll() {} }));
vi.doMock('$app/state', () => ({ page: { url: new URL('http://localhost/'), params: {}, state: {} } }));
vi.doMock('$app/stores', () => ({ page: { subscribe: (f) => (f({ url: new URL('http://localhost/') }), () => {}) } }));
vi.doMock('$app/environment', () => ({ browser: false, dev: true, building: false, version: 'x' }));

/** the glTF writer reads its own blobs back with this */
globalThis.FileReader ??= class {
	async readAsArrayBuffer(blob) {
		this.result = await blob.arrayBuffer();
		this.onloadend?.();
	}
	async readAsDataURL(blob) {
		this.result = 'data:' + blob.type + ';base64,' + Buffer.from(await blob.arrayBuffer()).toString('base64');
		this.onloadend?.();
	}
};

/** the weights worker, run in this thread on the same pure functions */
class InlineWorker {
	listeners = new Set();
	addEventListener(_t, f) { this.listeners.add(f); }
	removeEventListener(_t, f) { this.listeners.delete(f); }
	terminate() {}
	async postMessage(d) {
		const { heatWeights, smoothWeights } = await import('../../../src/lib/rig/weightsCore.js');
		let out;
		try {
			const mesh = { positions: d.positions, index: d.index ?? null };
			const r = d.op === 'smooth' ? smoothWeights(mesh, d.joints, d.weights, { steps: d.steps }) : heatWeights(mesh, d.bones, { steps: d.steps });
			out = { id: d.id, joints: r.joints, weights: r.weights };
		} catch (error) {
			out = { id: d.id, error: String(error?.message ?? error) };
		}
		for (const f of [...this.listeners]) f({ data: out });
	}
}
globalThis.Worker = InlineWorker;

/** mulberry32 @param {number} seed */
export function rng(seed) {
	let a = seed >>> 0;
	const next = () => {
		a = (a + 0x6d2b79f5) >>> 0;
		let t = Math.imul(a ^ (a >>> 15), 1 | a);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
	return { next, int: (n) => Math.floor(next() * n), pick: (l) => l[Math.floor(next() * l.length)], num: (lo, hi) => Math.round((lo + next() * (hi - lo)) * 100) / 100, bool: (p = 0.5) => next() < p };
}

/** ids and Math.random from one seed, so a case replays the same @param {number} seed */
export function seedIds(seed) {
	const r = rng(seed ^ 0x5bd1e995);
	vi.spyOn(Math, 'random').mockImplementation(r.next);
	vi.spyOn(crypto, 'randomUUID').mockImplementation(() => {
		const h = Array.from({ length: 32 }, () => Math.floor(r.next() * 16).toString(16)).join('');
		return h.slice(0, 8) + '-' + h.slice(8, 12) + '-4' + h.slice(13, 16) + '-8' + h.slice(17, 20) + '-' + h.slice(20);
	});
}

/** the gizmo, as far as an edit asks for it */
const gizmo = () => {
	const g = { object: undefined, attach: (o) => ((g.object = o), g), detach: () => ((g.object = undefined), g) };
	return new Proxy(g, { get: (t, k) => (k in t ? t[k] : typeof k === 'string' && /^(set|get|add|remove|update|dispatch)/.test(k) ? () => {} : undefined) });
};

// a lazy part (`import()` inside the app) is looked up when it is asked for, so the person who acts must be the one whose
// modules the runner holds: without this, A's lazy parts come from the world opened last
const held = new Map();
let current = null;
const nodes = () => globalThis.__vitest_worker__.evaluatedModules.idToModuleMap;
const keep = () => new Map([...nodes()].filter(([, n]) => n.evaluated || n.promise).map(([k, n]) => [k, [n.promise, n.exports, n.evaluated]]));
/** this person acts now @param {any} W */
export function enter(W) {
	if (current === W) return;
	if (current) held.set(current, keep());
	const mine = held.get(W);
	for (const [k, n] of nodes()) {
		if (/\/vitest\/dist\/|vitest-virtual|@vitest\/dist|^mock:|tests\/unit\/rules/.test(k)) continue;
		const row = mine.get(k);
		[n.promise, n.exports, n.evaluated] = row ?? [undefined, undefined, false];
	}
	current = W;
}

/** One set of the app's modules. A second call is a second person: nothing is shared but three. @param {string} id */
export async function openWorld(id) {
	if (current) held.set(current, keep());
	current = null;
	vi.resetModules();
	const L = (p) => import(/* @vite-ignore */ '../../../src/' + p);
	const [scene, app, history, act, geo, cmd, fmt, apply, wire, stamps, valid, anims, prev, joints, multi, tags, fur, hair, con, rig, hum, graph, bones, physics, mats, water, subdiv, wet, face, seq, keys, flows, glb, geomEdit, variants, picturePlane, seqSync] = await Promise.all(
		['stores/sceneStore.js', 'stores/appStore.js', 'lib/history.js', 'lib/objectActions.js', 'lib/geometries.svelte.js', 'lib/commandsHandler.svelte.js', 'lib/sessionFormat.js', 'lib/sessionApply.js', 'lib/wire/apply.js', 'lib/wire/stamps.js', 'lib/wireValidate.js', 'lib/animatedImports.js', 'lib/animationPreview.js', 'lib/joints.js', 'lib/multiEdit.js', 'lib/objectTags.js', 'lib/fur/furActions.js', 'lib/hair/hairActions.js', 'lib/rig/constraintEdit.js', 'lib/rig/rigFixes.js', 'lib/humanoid/humanoidRig.js', 'lib/tpanim/animGraphRuntime.js', 'lib/rig/bonesBuild.js', 'lib/physics.js', 'lib/materialsHandler.js', 'lib/water/waterActions.js', 'lib/subdivProp.js', 'lib/weather/wetActions.js', 'lib/tpanim/clipAssets.js', 'lib/sequences.js', 'lib/rig/constraintKeys.js', 'lib/flowGraphs.js', 'lib/gltfOptimize/glbPost.js', 'lib/geometryEdit.js', 'lib/materialVariants.js', 'lib/explorerImagePlane.js', 'lib/sequenceSync.js'].map(L)
	);
	await L('lib/heldModels.js');
	const W = { id, scene, app, history, act, geo, cmd, fmt, apply, wire, stamps, valid, anims, prev, joints, multi, tags, fur, hair, con, rig, hum, graph, bones, physics, mats, water, subdiv, wet, face, seq, keys, flows, glb, geomEdit, variants, picturePlane, seqSync, out: [] };
	seq.registerSequenceBroadcast((id, doc) => seqSync.localBroadcast(id, doc));
	seq.registerSequenceHistory(seqSync.localHistory);
	W.root = () => read(scene.objectsGroup);
	scene.objectsGroup.set(new THREE.Group());
	scene.TControls.set(gizmo());
	const conn = { peer: 'other', open: true, send() {} };
	app.peers.set({ peer: { id }, connections: {}, open: true, send: (m) => void W.out.push(m), broadcast: (m) => void W.out.push(m), sendTo: () => {} });
	W.receive = (m) => {
		enter(W);
		const data = structuredClone(m);
		if (!valid.validateWireMessage(data)) throw new Error('refused by the shape table: ' + m.type);
		stamps.boundStamps(data);
		const f = Object.hasOwn(wire.APPLY, data.type) ? wire.APPLY[data.type] : null;
		if (!f) throw new Error('no applier: ' + data.type);
		const dispatch = (d) => wire.APPLY[d.type]?.(W.self, conn, d, dispatch);
		at(1000, () => f(W.self, conn, data, dispatch)); // two moves close together are eased over real time
	};
	current = W;
	W.self = { connections: {}, send() {}, noteHeld() {} };
	return W;
}

export const read = (store) => {
	let v;
	store.subscribe((x) => (v = x))();
	return v;
};

/** let every parse, lazy part and microtask land */
export async function settle(W, turns = 6, draw = true) {
	enter(W);
	for (let i = 0; i < turns; i++) await new Promise((r) => setImmediate(r));
	for (let i = 0; i < 400 && read(W.rig.rigBusy); i++) await new Promise((r) => setImmediate(r));
	if (draw) frame(W);
}
let later = 0;
/** what drawing a frame does, half a second after the one before (parked messages are looked at that often) */
function frame(W) {
	at(600, () => W.anims.tickAnimatedMixers());
	W.root().updateMatrixWorld(true);
}
/** run `f` some ms after everything before it @param {number} ms @param {() => void} f */
function at(ms, f) {
	later += ms;
	const real = Date.now;
	const old = performance.now;
	const t = real.call(Date) + later, p = old.call(performance) + later;
	Date.now = () => t;
	performance.now = () => p;
	try {
		f();
	} finally {
		Date.now = real;
		performance.now = old;
	}
}

/** nothing to undo or redo (a recorded step empties the redo side) */
export function forget(W) {
	W.history.recordEntry({ kind: 'none' });
	W.history.undoStack.set([]);
}

/** an empty scene, empty undo stack, nobody's leftovers */
export async function reset(W) {
	enter(W);
	W.water.flushWaterEdits();
	W.cmd.clearSceneLocal();
	await settle(W, 2);
	W.scene.objectsGroup.set(new THREE.Group());
	forget(W);
	W.act.deselectObject();
	W.prev.dropAllAnimations();
	W.joints.sceneJoints.set([]);
	W.seq.clearSequences();
	W.out.length = 0;
}

// ---- fixtures ------------------------------------------------------------------------------

/** a small rigged model: a body on five bones (left / right arms), two clips @param {any} W */
export function rigBytes(W) {
	const names = ['hips', 'spine', 'head', 'arm_L', 'arm_R'];
	const at = [[0, 0.5, 0], [0, 0.5, 0], [0, 0.4, 0], [0.4, 0.2, 0], [-0.4, 0.2, 0]];
	const parent = [-1, 0, 1, 1, 1];
	const world = [];
	at.forEach((t, i) => world.push(parent[i] < 0 ? t : t.map((v, k) => v + world[parent[i]][k])));
	const pos = [], joints = [], weights = [], index = [];
	const ring = [[0.1, 0.1], [-0.1, 0.1], [-0.1, -0.1], [0.1, -0.1]];
	for (let b = 0; b < 5; b++) for (const y of [-0.1, 0.1]) for (const [x, z] of ring) {
		pos.push(world[b][0] + x, world[b][1] + y, world[b][2] + z);
		joints.push(b, Math.max(0, parent[b]), 0, 0);
		weights.push(y > 0 ? 1 : 0.5, y > 0 ? 0 : 0.5, 0, 0);
	}
	for (let b = 0; b < 5; b++) for (let s = 0; s < 4; s++) {
		const a = b * 8 + s, c = b * 8 + ((s + 1) % 4);
		index.push(a, c, a + 4, c, c + 4, a + 4);
	}
	const inv = world.flatMap((w) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -w[0], -w[1], -w[2], 1]);
	const chunks = [new Float32Array(pos), new Uint8Array(joints), new Float32Array(weights), new Uint16Array(index), new Float32Array(inv), new Float32Array([0, 1]), new Float32Array([0, 0, 0, 1, 0, 0.7071068, 0, 0.7071068])];
	const views = [];
	let size = 0;
	for (const c of chunks) (views.push({ buffer: 0, byteOffset: size, byteLength: c.byteLength }), (size += Math.ceil(c.byteLength / 4) * 4));
	const bin = new Uint8Array(size);
	chunks.forEach((c, i) => bin.set(new Uint8Array(c.buffer), views[i].byteOffset));
	const clip = (name, node) => ({ name, samplers: [{ input: 5, output: 6, interpolation: 'LINEAR' }], channels: [{ sampler: 0, target: { node, path: 'rotation' } }] });
	const n = pos.length / 3;
	const json = {
		asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0, 5] }],
		nodes: [...names.map((name, i) => ({ name, translation: at[i], children: parent.map((p, k) => (p === i ? k : -1)).filter((k) => k >= 0) })).map((o) => (o.children.length ? o : (delete o.children, o))), { name: 'Body', mesh: 0, skin: 0 }],
		meshes: [{ name: 'Body', primitives: [{ attributes: { POSITION: 0, JOINTS_0: 1, WEIGHTS_0: 2 }, indices: 3, material: 0 }] }],
		materials: [{ name: 'Skin', pbrMetallicRoughness: { baseColorFactor: [0.8, 0.5, 0.3, 1], metallicFactor: 0, roughnessFactor: 0.7 } }],
		skins: [{ joints: [0, 1, 2, 3, 4], inverseBindMatrices: 4 }],
		animations: [clip('Idle', 2), clip('Walk', 3)],
		accessors: [
			{ bufferView: 0, componentType: 5126, count: n, type: 'VEC3', min: [-1, 0, -1], max: [1, 2, 1] },
			{ bufferView: 1, componentType: 5121, count: n, type: 'VEC4' },
			{ bufferView: 2, componentType: 5126, count: n, type: 'VEC4' },
			{ bufferView: 3, componentType: 5123, count: index.length, type: 'SCALAR' },
			{ bufferView: 4, componentType: 5126, count: 5, type: 'MAT4' },
			{ bufferView: 5, componentType: 5126, count: 2, type: 'SCALAR', min: [0], max: [1] },
			{ bufferView: 6, componentType: 5126, count: 2, type: 'VEC4' }
		],
		bufferViews: views, buffers: [{ byteLength: size }]
	};
	const glb = W.glb.packGlb(json, bin);
	return glb.buffer.slice(glb.byteOffset, glb.byteOffset + glb.byteLength);
}

/** put a rigged model in the scene the way an import does */
export async function placeRig(W, uuid, name, pos, record = true) {
	await W.anims.applyObjectFile({ uuid, name, kind: 'gltf', buffer: rigBytes(W), pos });
	const root = W.root().getObjectByProperty('uuid', uuid);
	if (record) W.anims.recordAnimatedImport(root);
	W.anims.sendAnimatedImport({ send: (m) => W.out.push(m), open: true, peer: '*' }, root);
	return root;
}

// ---- the picture ---------------------------------------------------------------------------

const round = (n) => (Number.isFinite(n) ? Math.round(n * 1e4) / 1e4 + 0 : String(n));
const tidy = (v, key = '') => {
	if (typeof v === 'number') return round(v);
	if (Array.isArray(v)) return v.map((x) => tidy(x));
	if (ArrayBuffer.isView(v) || v instanceof ArrayBuffer) return hash(v);
	if (v && typeof v === 'object') {
		const o = {};
		for (const k of Object.keys(v).sort()) if (!VOLATILE.has(k) && !k.startsWith('__') && v[k] !== undefined && typeof v[k] !== 'function') o[k] = tidy(v[k], k);
		return o;
	}
	return v;
};
/** stamps say when, not what */
const VOLATILE = new Set(['changedAt', 'stampedAt', 'metaAt', 'orderAt', 'resetAt', 'at', 'animatedClips', 'gltfPrimitive', 'moved', 'gone']);
const hash = (v) => createHash('sha1').update(new Uint8Array(v.buffer ?? v, v.byteOffset ?? 0, v.byteLength)).digest('hex').slice(0, 10);
const numbers = (a) => (a ? createHash('sha1').update(Array.from(a.array, round).join()).digest('hex').slice(0, 10) + ':' + a.count : null);
const euler = (o) => {
	const q = o.quaternion.clone().normalize();
	if (q.w < -1e-6 || (Math.abs(q.w) <= 1e-6 && q.x + q.y + q.z < 0)) q.set(-q.x, -q.y, -q.z, -q.w);
	return q.toArray().map(round);
};
const lookOf = (m, tint) => m && { type: m.type, color: m.color?.getHexString(), emissive: tint === undefined ? m.emissive?.getHexString() : tint.toString(16).padStart(6, '0'), glow: round(m.emissiveIntensity ?? 0), rough: round(m.roughness ?? 0), metal: round(m.metalness ?? 0), opacity: round(m.opacity), wire: !!m.wireframe, side: m.side };

/** Everything a person would call the scene, as plain data; `order` = the rows' order too. @param {any} W @param {{order?: boolean}} [o] */
export function picture(W, o = {}) {
	return leave(full(W, o));
}
/**
 * Open breaks (known.test.js) the search steps around, so it goes on to the next one. RULES_FACE=rigRows,late meets them
 * again: do that when a fix lands, then take the name out here.
 * rigRows 1 + 2, rigFlags 3 + 7, rigInside 4 + 14, fast 5, rigCopy 6, late 8, shapeType 9, clipsOff 10, provenance 11, shadow 12, rows 13,
 * tint 17, snap 18, inner 19 + 20, jointIn 21, mapName 22, stale 16
 */
const FACE = new Set((process.env.RULES_FACE ?? '').split(','));
export const DODGE = new Set(['rigRows', 'rigFlags', 'rigInside', 'fast', 'rigCopy', 'late', 'shapeType', 'clipsOff', 'provenance', 'shadow', 'shadowMapSize', 'rows', 'tint', 'snap', 'inner', 'jointIn', 'mapName', 'stale'].filter((k) => !FACE.has(k)));
const KNOWN = DODGE;
function leave(p) {
	for (const row of Object.values(p.objects)) for (const k of KNOWN) delete row.data?.[k];
	if (KNOWN.has('tint')) for (const row of Object.values(p.objects)) for (const m of [row.look].flat()) if (m?.emissive === '2a4d8f') m.emissive = '000000';
	if (KNOWN.has('shapeType')) for (const row of Object.values(p.objects)) if (row.shape) (delete row.shape.type, delete row.shape.params);
	if (KNOWN.has('rows')) for (const row of [p, ...Object.values(p.objects)]) if (row.rows) row.rows = row.rows.filter((id) => !p.objects[id]?.file);
	return p;
}
/** the same with nothing taken out */
export function full(W, o = {}) {
	const root = W.root();
	const objects = {};
	const tints = {}; // what the selection's highlight lies over
	root.traverse((n) => Object.assign(tints, W.act.selectionTintOriginals(n.uuid) ?? {}));
	const walk = (node, parent) => {
		const file = W.anims.animatedImportPayload(node.uuid);
		const g = node.geometry;
		const row = {
			name: node.name, type: node.type, parent, pos: node.position.toArray().map(round), rot: euler(node), scale: node.scale.toArray().map(round),
			visible: node.visible, shadow: [node.castShadow, node.receiveShadow], renderOrder: node.renderOrder, culled: node.frustumCulled,
			data: tidy(node.userData)
		};
		if (DODGE.has('snap') && node.userData.attachTo) delete row.pos, delete row.rot; // it follows a moving bone
		if (g) row.shape = { type: g.type, params: tidy(g.parameters ?? null), pos: numbers(g.attributes?.position), index: numbers(g.index) };
		if (node.material) row.look = Array.isArray(node.material) ? node.material.map((m) => lookOf(m)) : lookOf(node.material, tints[node.uuid]);
		if (node.isLight) row.light = { color: node.color.getHexString(), intensity: round(node.intensity), distance: round(node.distance ?? 0), angle: round(node.angle ?? 0) };
		objects[node.uuid] = row;
		if (file) {
			// a model that travels as its file: its inside gets new ids at each parse, so it is told by name
			const inside = [];
			const kids = [];
			const isOwn = (n) => !n.userData?.__effect && !/^(fur|hair)-/.test(n.name);
			node.traverse((n) => {
				if (n === node || !isOwn(n)) return;
				inside.push([n.name, n.type, n.parent?.name && n.parent !== node ? n.parent.name : '', n.position.toArray().map(round).join(), n.visible, n.isSkinnedMesh ? numbers(n.geometry.attributes.skinIndex) + numbers(n.geometry.attributes.skinWeight) : '', n.material ? JSON.stringify(lookOf(n.material, tints[n.uuid])) : '', JSON.stringify(tidy(n.userData))].join('|'));
			});
			row.file = hash(file);
			row.inside = inside;
			void kids;
			return;
		}
		if (o.order) row.rows = node.children.map((c) => c.uuid);
		for (const c of node.children) walk(c, node.uuid);
	};
	for (const c of root.children) walk(c, 'root');
	const models = {};
	for (const [k, v] of Object.entries(read(W.anims.animatedObjects))) if (objects[k]) models[k] = tidy({ clips: v.clips, clip: v.clip ?? null, playing: !!v.playing, speed: v.speed });
	return {
		objects,
		...(o.order ? { rows: root.children.map((c) => c.uuid) } : {}),
		models,
		// a deleted object's clips wait in the store for an undo; a save leaves them out
		clips: tidy(Object.fromEntries(Object.entries(read(W.prev.animations)).filter(([k]) => objects[k]))),
		joints: tidy([...read(W.joints.sceneJoints)].sort((a, b) => (a.id < b.id ? -1 : 1))),
		sequences: tidy(read(W.seq.sequences))
	};
}

/** the first few places two pictures differ @returns {string[]} */
export function differences(a, b, path = '', out = []) {
	if (out.length >= 12 || a === b) return out;
	if (a && b && typeof a === 'object' && typeof b === 'object' && Array.isArray(a) === Array.isArray(b)) {
		for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) differences(a[k], b[k], path + '/' + k, out);
		return out;
	}
	if (typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) <= 2.5e-4) return out;
	const s = (v) => (v === undefined ? 'absent' : JSON.stringify(v).slice(0, 90));
	out.push(path + ': ' + s(a) + ' -> ' + s(b));
	return out;
}
