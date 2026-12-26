// @ts-nocheck: test fixtures read as plain data
// The headless scene the rule tests drive: the app's own modules (stores, undo stack, save, load, wire appliers), a
// recording peer in place of the network, and one picture of everything a person would call "the scene".
import { vi } from 'vitest';
import * as THREE from 'three';
import { CORE_NODE_VERSIONS } from '../../../src/lib/nodes/nodeVersions.js'; // a leaf
import { createHash } from 'node:crypto';
import { memoryStore } from './store.js';

// a rune file loads here as plain values: nothing in these tests reads a rune reactively
const plain = (v) => v;
globalThis.$state = Object.assign(plain, { raw: plain, snapshot: (v) => structuredClone(v) });
globalThis.$derived = Object.assign(plain, { by: (f) => f() });
globalThis.$effect = Object.assign(() => {}, { root: () => () => {}, pre: () => {} });

vi.doMock('$app/navigation', () => ({ goto: async () => {}, pushState() {}, replaceState() {}, beforeNavigate() {}, afterNavigate() {}, onNavigate() {}, invalidateAll() {} }));
vi.doMock('$app/state', () => ({ page: { url: new URL('http://localhost/'), params: {}, state: {} } }));
vi.doMock('$app/stores', () => ({ page: { subscribe: (f) => (f({ url: new URL('http://localhost/') }), () => {}) } }));
vi.doMock('$app/environment', () => ({ browser: false, dev: true, building: false, version: 'x' }));

globalThis.indexedDB ??= memoryStore();

/** the glTF writer reads its own blobs back with this */
globalThis.ProgressEvent ??= class { constructor(type, o) { Object.assign(this, { type }, o); } };
globalThis.FileReader ??= class {
	addEventListener(k, f) { this['on' + k] = f; }
	async done(work) {
		try { this.result = await work; this.onload?.({ target: this }); } catch (error) { this.error = error; this.onerror?.({ target: this }); }
		this.onloadend?.({ target: this });
	}
	readAsArrayBuffer(blob) { return this.done(blob.arrayBuffer()); }
	readAsText(blob) { return this.done(blob.text()); }
	readAsDataURL(blob) { return this.done(blob.arrayBuffer().then((b) => 'data:' + blob.type + ';base64,' + Buffer.from(b).toString('base64'))); }
};

/** a worker, run in this thread: its own file is loaded once and gets the messages (one worker's turn at a time) */
const workerFiles = new Map();
let turnOf = Promise.resolve();
class InlineWorker {
	listeners = new Set();
	gone = false;
	constructor(url) { this.path = '/src/' + String(url).split('?')[0].split('/src/').pop(); }
	addEventListener(t, f) { if (t === 'message') this.listeners.add(f); }
	removeEventListener(_t, f) { this.listeners.delete(f); }
	terminate() { this.gone = true; }
	postMessage(d) {
		const data = structuredClone(d);
		turnOf = turnOf.then(async () => {
			const before = globalThis.self;
			const say = (m) => queueMicrotask(() => { if (this.gone) return; for (const f of [...this.listeners]) f({ data: m }); this.onmessage?.({ data: m }); });
			const on = new Set();
			globalThis.self = { postMessage: say, addEventListener: (t, f) => t === 'message' && on.add(f), location: globalThis.location };
			try {
				if (!workerFiles.has(this.path)) {
					await import(/* @vite-ignore */ this.path);
					workerFiles.set(this.path, [self.onmessage, ...on].filter(Boolean));
				}
				for (const f of workerFiles.get(this.path)) await f({ data });
			} catch (error) {
				this.onerror?.({ message: String(error?.message ?? error), preventDefault() {} });
			} finally {
				if (before === undefined) delete globalThis.self;
				else globalThis.self = before;
			}
		});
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

/** the objects hang in the scene, as in the app: an answer to a newcomer walks up to it */
const holder = () => {
	const top = new THREE.Group();
	new THREE.Scene().add(top);
	return top;
};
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
export async function openWorld(id, first = null) {
	if (current) held.set(current, keep());
	current = null;
	vi.resetModules();
	const L = (p) => import(/* @vite-ignore */ '../../../src/' + p);
	await first?.(L);
	const [scene, app, history, act, geo, cmd, fmt, apply, wire, stamps, valid, anims, prev, joints, multi, tags, fur, hair, con, rig, hum, graph, bones, physics, mats, water, subdiv, wet, face, seq, keys, flows, glb, geomEdit, variants, picturePlane, seqSync] = await Promise.all(
		['stores/sceneStore.js', 'stores/appStore.js', 'lib/history.js', 'lib/objectActions.js', 'lib/geometries.svelte.js', 'lib/commandsHandler.svelte.js', 'lib/sessionFormat.js', 'lib/sessionApply.js', 'lib/wire/apply.js', 'lib/wire/stamps.js', 'lib/wireValidate.js', 'lib/animatedImports.js', 'lib/animationPreview.js', 'lib/joints.js', 'lib/multiEdit.js', 'lib/objectTags.js', 'lib/fur/furActions.js', 'lib/hair/hairActions.js', 'lib/rig/constraintEdit.js', 'lib/rig/rigFixes.js', 'lib/humanoid/humanoidRig.js', 'lib/tpanim/animGraphRuntime.js', 'lib/rig/bonesBuild.js', 'lib/physics.js', 'lib/materialsHandler.js', 'lib/water/waterActions.js', 'lib/subdivProp.js', 'lib/weather/wetActions.js', 'lib/tpanim/clipAssets.js', 'lib/sequences.js', 'lib/rig/constraintKeys.js', 'lib/flowGraphs.js', 'lib/gltfOptimize/glbPost.js', 'lib/geometryEdit.js', 'lib/materialVariants.js', 'lib/explorerImagePlane.js', 'lib/sequenceSync.js'].map(L)
	);
	await L('lib/heldModels.js');
	const W = { id, scene, app, history, act, geo, cmd, fmt, apply, wire, stamps, valid, anims, prev, joints, multi, tags, fur, hair, con, rig, hum, graph, bones, physics, mats, water, subdiv, wet, face, seq, keys, flows, glb, geomEdit, variants, picturePlane, seqSync, out: [] };
	W.graphs = await L('stores/flowStore.js');
	seq.registerSequenceBroadcast((id, doc) => seqSync.localBroadcast(id, doc));
	seq.registerSequenceHistory(seqSync.localHistory);
	/** one more part of the app, this person's own */
	W.load = (p) => (enter(W), L(p));
	W.root = () => read(scene.objectsGroup);
	scene.objectsGroup.set(holder());
	scene.TControls.set(gizmo());
	const conn = { peer: 'other', open: true, send: (m) => void (W.apart ? W.answers : W.out).push(m) };
	W.answers = []; // what is sent to one person only; `W.apart` keeps it out of `W.out`
	W.conn = conn;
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
	/** what this person sends somebody who joins now @returns {Promise<any[]>} */
	W.answer = async () => {
		enter(W);
		const out = W.out.splice(0);
		const peers = read(app.peers);
		peers.connections = { late: { ...conn, peer: 'late' } };
		cmd.sendObjects('late');
		for (const f of [prev.sendAnimations, joints.sendJoints, seqSync.sendSequences]) f('late');
		(await W.load('lib/nodesHandler.js')).sendNodes('late');
		// each object is written on its own, some in real time: until nothing more comes
		for (let quiet = 0, n = 0, i = 0; quiet < 6 && i < 300; i++) (await settle(W, 2), await new Promise((r) => setTimeout(r, 3)), (quiet = W.out.length === n && n ? quiet + 1 : 0), (n = W.out.length));
		peers.connections = {};
		const got = W.out.splice(0);
		W.out.push(...out);
		return got;
	};
	current = W;
	// what the page's own link object keeps per person: sets, maps and small calls
	const keeps = { connections: {}, send() {}, noteHeld() {}, cameBack: new Set(), sawReturn: new Set(), openedPeers: new Set(), gracefulLeft: new Set(), removedPeers: new Set(), kindReshared: new Set(), askingOnly: new Set(), waitForHost: new Set(), approvedBy: new Map(), reconnecting: new Map(), windowOpenedAt: new Map(), peer: { id } };
	W.self = new Proxy(keeps, { get: (t, k) => (k in t ? t[k] : typeof k === 'string' ? () => undefined : undefined) });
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
	W.scene.objectsGroup.set(holder());
	forget(W);
	W.act.deselectObject();
	W.prev.dropAllAnimations();
	W.joints.sceneJoints.set([]);
	W.seq.clearSequences();
	W.graphs.clearGraphs();
	W.out.length = 0;
}

// ---- fixtures ------------------------------------------------------------------------------

/** a body of five bones: [name, parent, place on the parent] */
const SMALL = [['hips', -1, [0, 0.5, 0]], ['spine', 0, [0, 0.5, 0]], ['head', 1, [0, 0.4, 0]], ['arm_L', 1, [0.4, 0.2, 0]], ['arm_R', 1, [-0.4, 0.2, 0]]];
/** a person: the bones a humanoid is told by */
export const PERSON = [['Hips', -1, [0, 1, 0]], ['Spine', 0, [0, 0.15, 0]], ['Chest', 1, [0, 0.2, 0]], ['Neck', 2, [0, 0.2, 0]], ['Head', 3, [0, 0.1, 0]],
	...['Left', 'Right'].flatMap((s, i) => { const x = i ? -1 : 1, k = 5 + i * 7; return [[s + 'UpperArm', 2, [0.2 * x, 0.1, 0]], [s + 'LowerArm', k, [0.3 * x, 0, 0]], [s + 'Hand', k + 1, [0.25 * x, 0, 0]], [s + 'UpperLeg', 0, [0.1 * x, -0.05, 0]], [s + 'LowerLeg', k + 3, [0, -0.45, 0]], [s + 'Foot', k + 4, [0, -0.42, 0]], [s + 'Toes', k + 5, [0, -0.06, 0.12]]]; })];
/** an animal on four legs, its nose along +x and its left at -z */
export const ANIMAL = (() => {
	const out = [['Root', -1, [0, 0.6, 0]], ['Hips', 0, [-0.3, 0, 0]], ['Spine', 0, [0.05, 0.02, 0]], ['Chest', 2, [0.2, 0, 0]], ['Neck', 3, [0.12, 0.08, 0]], ['Neck2', 4, [0.08, 0.08, 0]], ['Head', 5, [0.08, 0.05, 0]]];
	for (const [e, on] of [['F', 3], ['H', 1]]) for (const [s, z] of [['L', -0.1], ['R', 0.1]]) {
		const k = out.length;
		out.push([e + 'Upper' + s, on, [0, -0.08, z]], [e + 'Lower' + s, k, [e === 'F' ? -0.04 : 0.05, -0.2, 0]], [e + 'Foot' + s, k + 1, [e === 'F' ? 0.03 : -0.06, -0.2, 0]], [e + 'Toe' + s, k + 2, [0.04, -0.1, 0]]);
	}
	return out;
})();
/** a small rigged model: a body on its bones, two clips, one face shape @param {any} W */
export function rigBytes(W, skeleton = SMALL) {
	const names = skeleton.map((b) => b[0]), parent = skeleton.map((b) => b[1]), at = skeleton.map((b) => b[2]), N = names.length;
	const swing = skeleton === SMALL ? [2, 3] : skeleton === PERSON ? [4, 5] : [6, 4];
	const world = [];
	at.forEach((t, i) => world.push(parent[i] < 0 ? t : t.map((v, k) => v + world[parent[i]][k])));
	const pos = [], joints = [], weights = [], index = [];
	const ring = [[0.1, 0.1], [-0.1, 0.1], [-0.1, -0.1], [0.1, -0.1]];
	for (let b = 0; b < N; b++) for (const y of [-0.1, 0.1]) for (const [x, z] of ring) {
		pos.push(world[b][0] + x, world[b][1] + y, world[b][2] + z);
		joints.push(b, Math.max(0, parent[b]), 0, 0);
		weights.push(y > 0 ? 1 : 0.5, y > 0 ? 0 : 0.5, 0, 0);
	}
	for (let b = 0; b < N; b++) for (let s = 0; s < 4; s++) {
		const a = b * 8 + s, c = b * 8 + ((s + 1) % 4);
		index.push(a, c, a + 4, c, c + 4, a + 4);
	}
	const inv = world.flatMap((w) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -w[0], -w[1], -w[2], 1]);
	const smile = pos.map((_, i) => (i % 3 === 1 && i < 24 ? 0.05 : 0));
	const chunks = [new Float32Array(pos), new Uint8Array(joints), new Float32Array(weights), new Uint16Array(index), new Float32Array(inv), new Float32Array([0, 1]), new Float32Array([0, 0, 0, 1, 0, 0.7071068, 0, 0.7071068]), new Float32Array(smile)];
	const views = [];
	let size = 0;
	for (const c of chunks) (views.push({ buffer: 0, byteOffset: size, byteLength: c.byteLength }), (size += Math.ceil(c.byteLength / 4) * 4));
	const bin = new Uint8Array(size);
	chunks.forEach((c, i) => bin.set(new Uint8Array(c.buffer), views[i].byteOffset));
	const clip = (name, node) => ({ name, samplers: [{ input: 5, output: 6, interpolation: 'LINEAR' }], channels: [{ sampler: 0, target: { node, path: 'rotation' } }] });
	const n = pos.length / 3;
	const json = {
		asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0, N] }],
		nodes: [...names.map((name, i) => ({ name, translation: at[i], children: parent.map((p, k) => (p === i ? k : -1)).filter((k) => k >= 0) })).map((o) => (o.children.length ? o : (delete o.children, o))), { name: 'Body', mesh: 0, skin: 0 }],
		meshes: [{ name: 'Body', primitives: [{ attributes: { POSITION: 0, JOINTS_0: 1, WEIGHTS_0: 2 }, indices: 3, material: 0, ...(skeleton === SMALL ? {} : { targets: [{ POSITION: 7 }] }) }], ...(skeleton === SMALL ? {} : { weights: [0], extras: { targetNames: ['smile'] } }) }],
		materials: [{ name: 'Skin', pbrMetallicRoughness: { baseColorFactor: [0.8, 0.5, 0.3, 1], metallicFactor: 0, roughnessFactor: 0.7 } }],
		skins: [{ joints: names.map((_, i) => i), inverseBindMatrices: 4 }],
		animations: skeleton === ANIMAL ? [clip('Bow', swing[0]), clip('Nudge', swing[1])] : [clip('Idle', swing[0]), clip('Walk', swing[1])],
		accessors: [
			{ bufferView: 0, componentType: 5126, count: n, type: 'VEC3', min: [-1, 0, -1], max: [1, 2, 1] },
			{ bufferView: 1, componentType: 5121, count: n, type: 'VEC4' },
			{ bufferView: 2, componentType: 5126, count: n, type: 'VEC4' },
			{ bufferView: 3, componentType: 5123, count: index.length, type: 'SCALAR' },
			{ bufferView: 4, componentType: 5126, count: N, type: 'MAT4' },
			{ bufferView: 5, componentType: 5126, count: 2, type: 'SCALAR', min: [0], max: [1] },
			{ bufferView: 6, componentType: 5126, count: 2, type: 'VEC4' },
			{ bufferView: 7, componentType: 5126, count: n, type: 'VEC3', min: [0, 0, 0], max: [0, 0.05, 0] }
		],
		bufferViews: views, buffers: [{ byteLength: size }]
	};
	const glb = W.glb.packGlb(json, bin);
	return glb.buffer.slice(glb.byteOffset, glb.byteOffset + glb.byteLength);
}

/** put a rigged model in the scene the way an import does */
export async function placeRig(W, uuid, name, pos, record = true, skeleton = SMALL) {
	await W.anims.applyObjectFile({ uuid, name, kind: 'gltf', buffer: rigBytes(W, skeleton), pos });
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
		if (v.vrmExpressions) { const face = Object.entries(v.vrmExpressions).filter(([, w]) => w); v = { ...v, vrmExpressions: face.length ? Object.fromEntries(face) : undefined }; } // a weight of 0 is no face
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
/** the rest of a material: only what is not at its usual value */
const moreOf = (m) => {
	const out = {};
	for (const k of ['clearcoat', 'clearcoatRoughness', 'transmission', 'thickness', 'sheen', 'iridescence', 'flatShading', 'vertexColors', 'transparent', 'depthWrite', 'alphaTest', 'toneMapped']) if (m[k] !== undefined && m[k] !== (m.constructor?.usual?.[k] ?? (k === 'depthWrite' || k === 'toneMapped' ? true : k === 'vertexColors' || k === 'flatShading' || k === 'transparent' ? false : 0))) out[k] = typeof m[k] === 'number' ? round(m[k]) : m[k];
	for (const k of ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'emissiveMap', 'aoMap', 'bumpMap']) if (m[k]) out[k] = [m[k].repeat?.toArray().map(round), m[k].offset?.toArray().map(round), round(m[k].rotation ?? 0)].join(';');
	return out;
};
const lookOf = (m, tint) => m && { type: m.type, color: m.color?.getHexString(), emissive: tint === undefined ? m.emissive?.getHexString() : tint.toString(16).padStart(6, '0'), glow: round(m.emissiveIntensity ?? 0), rough: round(m.roughness ?? 0), metal: round(m.metalness ?? 0), opacity: round(m.opacity), wire: !!m.wireframe, side: m.side, ...moreOf(m), ...(m.userData?.slot ? { slot: tidy(m.userData.slot) } : {}) };

/** Everything a person would call the scene, as plain data; `order` = the rows' order too. @param {any} W @param {{order?: boolean}} [o] */
export function picture(W, o = {}) {
	const back = W.prev.parkAuthoredAtBase(); // a clip that plays is not an edit
	try {
		return leave(full(W, o));
	} finally {
		back();
	}
}
/**
 * Open breaks (known.test.js) the search steps around, so it goes on to the next one. RULES_FACE=rigFlags,snap meets them
 * again: do that when a fix lands, then take the name out here.
 * rigFlags 31, rigInside 32, arriving 33, shapeType 9, clipsOff 10, shadow 12, rows 13 + 25, tint 17, snap 18, jointIn 21, stale 16, speed 24, plays 23,
 * slotOff (the grey stand-in)
 */
const FACE = new Set((process.env.RULES_FACE ?? '').split(','));
export const DODGE = new Set(['rigFlags', 'rigInside', 'arriving', 'shapeType', 'clipsOff', 'shadow', 'shadowMapSize', 'rows', 'tint', 'snap', 'jointIn', 'stale', 'speed', 'plays', 'slotOff'].filter((k) => !FACE.has(k)));
const KNOWN = DODGE;
function leave(p) {
	for (const row of Object.values(p.objects)) for (const k of KNOWN) delete row.data?.[k];
	if (KNOWN.has('tint')) for (const row of Object.values(p.objects)) for (const m of [row.look].flat()) if (m?.emissive === '2a4d8f') m.emissive = '000000';
	if (KNOWN.has('tint')) for (const row of Object.values(p.objects)) if (row.inside) row.inside = row.inside.map((r) => r.replaceAll('"emissive":"2a4d8f"', '"emissive":"000000"'));
	if (KNOWN.has('speed')) delete p.speeds;
	if (KNOWN.has('plays')) for (const [id, m] of Object.entries(p.models)) (m.clips?.sort(), delete m.clip, delete m.playing, delete m.speed, p.objects[id].inside && (p.objects[id].inside = p.objects[id].inside.map((row) => row.replace(/^([^|]*\|[^|]*\|[^|]*)\|[^|]*/, '$1'))));
	if (KNOWN.has('slotOff')) for (const row of Object.values(p.objects)) if (Array.isArray(row.look)) row.look = row.look.map((m) => (row.look.length > 1 ? 'slot' : m));
	if (KNOWN.has('shapeType')) for (const row of Object.values(p.objects)) if (row.shape) (delete row.shape.type, delete row.shape.params);
	if (KNOWN.has('rows')) for (const row of [p, ...Object.values(p.objects)]) if (row.rows) row.rows = row.rows.filter((id) => !p.objects[id]?.file);
	return p;
}
/** the graphs as a save writes them */
function graphsOf(W, objects) {
	const all = W.flows.serializeGraphs(({ selected, dragging, measured, ...n }) => n, ({ selected, ...e }) => e, {});
	for (const g of Object.values(all)) g.nodes = g.nodes?.filter((n) => !n.data?.main); // the links a load puts in the main graph (each object's graph, a module's code), by design
	// a save writes the version of a node's kind on it, a node just made has none: the same node (any other version is told)
	for (const g of Object.values(all)) g.nodes = g.nodes?.map(({ v, ...n }) => (v === undefined || v === CORE_NODE_VERSIONS[n.type]?.v ? n : { v, ...n }));
	return tidy(Object.fromEntries(Object.entries(all).filter(([k, g]) => g?.nodes?.length && (!/-/.test(k) || objects[k]))));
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
		if (row.data.name === node.name) delete row.data.name; // the glTF writer's echo of the name
		if (DODGE.has('snap') && node.userData.attachTo) delete row.pos, delete row.rot; // it follows a moving bone
		if (g) row.shape = { type: g.type, params: tidy(g.parameters ?? null), pos: numbers(g.attributes?.position), index: numbers(g.index) };
		if (node.material) row.look = Array.isArray(node.material) ? node.material.map((m) => lookOf(m)) : lookOf(node.material, tints[node.uuid]);
		if (node.isLight) row.light = { color: node.color.getHexString(), intensity: round(node.intensity), distance: round(node.distance ?? 0), angle: round(node.angle ?? 0), ...(node.decay !== undefined ? { decay: round(node.decay) } : {}), ...(node.penumbra !== undefined ? { penumbra: round(node.penumbra) } : {}), ...(node.isRectAreaLight ? { size: [round(node.width), round(node.height)] } : {}), ...(node.groundColor ? { ground: node.groundColor.getHexString() } : {}), ...(node.target ? { aim: node.target.position.toArray().map(round) } : {}) };
		objects[node.uuid] = row;
		if (file) {
			// a model that travels as its file: its inside gets new ids at each parse, so it is told by name
			const inside = [];
			const kids = [];
			const isOwn = (n) => !n.userData?.__effect && !/^(fur|hair)-/.test(n.name);
			node.traverse((n) => {
				if (n === node || !isOwn(n)) return;
				const moves = read(W.anims.animatedObjects)[node.uuid]?.playing || W.anims.clipRefsOf(node).length || node.userData.character?.clips?.length; // its clips move the bones
				inside.push([n.name, n.type, n.parent?.name && n.parent !== node ? n.parent.name : '', moves ? '' : n.position.toArray().map(round).join(), n.visible, n.isSkinnedMesh ? numbers(n.geometry.attributes.skinIndex) + numbers(n.geometry.attributes.skinWeight) : '', n.material ? JSON.stringify(lookOf(n.material, tints[n.uuid])) : '', JSON.stringify(tidy(n.userData))].join('|'));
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
		sequences: tidy(read(W.seq.sequences)),
		graphs: graphsOf(W, objects),
		speeds: Object.fromEntries(Object.keys(objects).map((u) => [u, round(read(W.prev.playback)[u]?.speed ?? 1)]).filter(([, v]) => v !== 1))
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
