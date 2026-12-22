// 69 T1 — SCRIPT NODES IN THE GUEST. scriptRuntime keeps everything it owned (the lint, the loop
// guard, the per-node time budget, the badge); what changed is WHERE the compiled function lives:
// here it is compiled and called inside the sandbox guest (engine.js), and this module is the host
// half that marshals the same arguments the function always got.
//
// `object` is the one argument that was a LIVE THREE.Object3D, and a live object is the way out of
// any sandbox (its parent chain, its material's image, its constructor). The guest gets a VIEW
// instead — uuid, name, type, position, rotation, scale, quaternion, visible, plus `material` and
// `userData` fetched only when the script touches them — with three-alike maths classes, and the
// methods scripts use (lookAt, rotateX/Y/Z, translateX/Y/Z, getWorldPosition). After the call the
// guest diffs the view against what it was handed and the host applies ONLY the changed fields,
// each through an allowlist with type checks. Calls stay synchronous, so a script still sees the
// pose the animations before it in the chain produced, in the same frame.

// @ts-ignore - no bundled three type declarations (project-wide)
import * as THREE from 'three';
import { newGuest, newForeignGuest, guestSources, sandboxNow, foreignPlay, runningKit, inKitScope, ownFunction, nestedTooDeep, codeStopped, TOO_DEEP, pausedText } from './engine.js';
import { verdictFor, capOf, refusalText, CAPS } from './capabilities.js';
import { isDroppedKey } from '../userDataKeys.js'; // fix-autosave-stamp: a leaf
import { registerParkHook } from '../parkHooks.js';

/** userData keys a script may not write (prototype keys; everything else is the scene author's) */
const BLOCKED_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
// whether an object is a draft (stays on this device) is the user's choice, never a script's
const LOCAL_KEYS = new Set(['__localOnly']);
/** a userData value larger than this (JSON chars) is not handed to the guest */
const USERDATA_VALUE_CAP = 20000;
const ORDERS = new Set(['XYZ', 'YXZ', 'ZXY', 'ZYX', 'YZX', 'XZY']);

/** the made-here guest (the main runtime) @type {import('./engine.js').Guest | null} */
let guest = null;
/** 116: one guest per runtime slot: '' = made here, else a foreign slot (engine.js foreignSlot)
 * @type {Map<string, {guest: any, sent: Map<string, string>, elapsedSent: number}>} */
const states = new Map();
/** 116: compiled id -> the slot it was compiled in (its calls go to the same guest) @type {Map<string, string>} */
const slotOfId = new Map();
/** compiled id -> its text: the engine stops a TEXT (engine.js blame) @type {Map<string, string>} */
const textOfId = new Map();
/** 116: is the scene in Play (flowRuntime sets it once a frame): the `play` cap reads it @param {boolean} on */
export function setScriptPlaying(on) {
	foreignPlay(on);
}
/** @param {string} slotKey */
function stateOf(slotKey) {
	let st = states.get(slotKey);
	if (!st) {
		st = { guest: null, sent: new Map(), elapsedSent: NaN };
		states.set(slotKey, st);
	}
	return st;
}
/** the object a running effect script is looking at @type {any} */
let current = null;
/** the api of the running script (flowRuntime.scriptApi) @type {any} */
let currentApi = null;

const finite = (/** @type {any} */ v) => typeof v === 'number' && Number.isFinite(v);

/** @param {any} material */
function materialView(material) {
	if (!material || Array.isArray(material)) return null;
	/** @type {Record<string, any>} */
	const view = {};
	if (material.color?.isColor) view.color = [material.color.r, material.color.g, material.color.b];
	if (material.emissive?.isColor) view.emissive = [material.emissive.r, material.emissive.g, material.emissive.b];
	for (const key of ['opacity', 'emissiveIntensity', 'roughness', 'metalness'])
		if (finite(material[key])) view[key] = material[key];
	for (const key of ['transparent', 'wireframe', 'visible']) if (typeof material[key] === 'boolean') view[key] = material[key];
	return view;
}

/** @param {any} userData */
function userDataView(userData) {
	/** @type {Record<string, any>} */
	const out = {};
	if (!userData || typeof userData !== 'object') return out;
	for (const key of Object.keys(userData)) {
		// fix-autosave-stamp: runtime scratch `__` keys are not the scene author's data
		if (BLOCKED_KEYS.has(key) || isDroppedKey(key)) continue;
		try {
			const json = JSON.stringify(userData[key]);
			if (json !== undefined && json.length <= USERDATA_VALUE_CAP) out[key] = JSON.parse(json);
		} catch {
			// a cycle / a BigInt: not script data
		}
	}
	return out;
}

// ---- 96 R2: the bones of the object a script runs on -------------------------------------------
//
// THE BASE RULE (golden rule 10, the shape constraintRuntime and propPlayback use): a bone pose a
// script wrote is LOCAL derived state laid over the bone's own pose. What a script wrote this tick
// is remembered (`posed`); the flow tick puts every such bone back before effects run again
// (restoreScriptBones), so a script starts each frame from the bones' own pose, exactly as `object`
// starts from its base, and a script that was stopped, deleted, paused or threw leaves the skeleton
// at rest. A bone something else moved since (a clip, a constraint, a rig fix) keeps that pose. Every
// serializer that parks (saves, the peer sync, exports) parks these too, through parkHooks.

/** root -> its rig: bones in traverse order + the static facts the guest caches by id @type {WeakMap<any, any>} */
const rigs = new WeakMap();
let rigIds = 0;
const _m = new THREE.Matrix4(),
	_p = new THREE.Vector3(),
	_q = new THREE.Quaternion(),
	_s = new THREE.Vector3();
/** @param {any} m @returns {number[]} p3 q4 s (uniform: x) */
function trsOf(m) {
	m.decompose(_p, _q, _s);
	return [_p.x, _p.y, _p.z, _q.x, _q.y, _q.z, _q.w, _s.x];
}
/** @param {any} root */
function rigOf(root) {
	const held = rigs.get(root);
	if (held) return held;
	/** @type {any[]} */
	const bones = [];
	root.traverse((/** @type {any} */ o) => o.isBone && bones.push(o));
	if (!bones.length) return null; // not cached: a model's nodes can land a moment later
	const index = new Map(bones.map((b, i) => [b, i]));
	// the REST pose = the skin's bind pose (a bone's bind matrix relative to its parent's), else its pose now
	/** @type {Map<any, any>} */
	const bind = new Map();
	root.traverse((/** @type {any} */ o) => {
		if (o.isSkinnedMesh && o.skeleton) o.skeleton.bones.forEach((/** @type {any} */ b, /** @type {number} */ i) => bind.has(b) || !o.skeleton.boneInverses[i] || bind.set(b, new THREE.Matrix4().copy(o.skeleton.boneInverses[i]).invert()));
	});
	root.updateWorldMatrix(true, true);
	const inv = new THREE.Matrix4().copy(root.matrixWorld).invert();
	/** @type {number[]} */
	const rest = [];
	const rig = {
		id: ++rigIds,
		bones,
		n: bones.map((b) => String(b.name)),
		par: bones.map((b) => (index.has(b.parent) ? /** @type {number} */ (index.get(b.parent)) : -1)),
		// a top bone's parent relative to the object (a model's own scene nodes sit between the two)
		base: bones.map((b) => (index.has(b.parent) ? null : b.parent && b.parent !== root ? trsOf(_m.multiplyMatrices(inv, b.parent.matrixWorld)) : [0, 0, 0, 0, 0, 0, 1, 1])),
		rest,
		/** @type {any} */
		scratch: null
	};
	for (const b of bones) {
		const w = bind.get(b),
			pw = bind.get(b.parent);
		if (w && pw) {
			const t = trsOf(new THREE.Matrix4().copy(pw).invert().multiply(w));
			rest.push(t[0], t[1], t[2], t[3], t[4], t[5], t[6]);
		} else rest.push(b.position.x, b.position.y, b.position.z, b.quaternion.x, b.quaternion.y, b.quaternion.z, b.quaternion.w);
	}
	rigs.set(root, rig);
	return rig;
}

/** root -> (bone -> {base, written, staged}): the bones a script posed this tick @type {Map<any, Map<any, {base: number[], written: number[], staged: boolean}>>} */
const posed = new Map();
/**
 * 96 union: WHO put a script pose back. A script that runs in the POSE STAGE (flowRuntime.runPoseStage: after the
 * mixers, before gait and constraints) poses its bones there, and only the stage may take them back
 * (preparePoseStage, before the next mixer pass). The flow tick is its own requestAnimationFrame loop: were it to
 * restore them, a tick that ran between the stage and the render would show the frame without the script.
 */
let stageWrites = false;
/** flowRuntime brackets runPoseStage with this @param {boolean} on */
export function setScriptBoneStage(on) {
	stageWrites = !!on;
}
const pose7 = (/** @type {any} */ b) => [b.position.x, b.position.y, b.position.z, b.quaternion.x, b.quaternion.y, b.quaternion.z, b.quaternion.w];
const shows7 = (/** @type {any} */ b, /** @type {number[]} */ a) =>
	b.position.x === a[0] && b.position.y === a[1] && b.position.z === a[2] && b.quaternion.x === a[3] && b.quaternion.y === a[4] && b.quaternion.z === a[5] && b.quaternion.w === a[6];
const put7 = (/** @type {any} */ b, /** @type {number[]} */ a) => {
	b.position.set(a[0], a[1], a[2]);
	b.quaternion.set(a[3], a[4], a[5], a[6]);
};

/**
 * 96 R2: every bone a script posed goes back on its own pose (one something else moved since keeps
 * that). The flow tick calls it before effects run; whatever does not pose a bone again this tick (a
 * stopped, deleted, paused or failing script) has therefore let go of it. Returns how many went back.
 * 96 union: `staged` picks one side: false = the bones posed from the flow tick (its own restore), true = the
 * bones posed in the pose stage (preparePoseStage); absent = all of them (a park, a test).
 * @param {boolean} [staged]
 */
export function restoreScriptBones(staged) {
	if (!posed.size) return 0;
	let n = 0;
	for (const [root, bones] of posed) {
		for (const [bone, e] of bones) {
			if (staged !== undefined && e.staged !== staged) continue;
			if (shows7(bone, e.written)) {
				put7(bone, e.base);
				n++;
			}
			bones.delete(bone);
		}
		if (!bones.size) posed.delete(root);
	}
	return n;
}

/** how many bones scripts hold posed right now (suites, the debug hook) */
export function scriptBonesPosed() {
	let n = 0;
	for (const bones of posed.values()) n += bones.size;
	return n;
}

// a save, the peer sync and the exports read base poses: lift the script poses for the read
registerParkHook(() => {
	if (!posed.size) return null;
	/** @type {[Map<any, any>, any, any][]} */
	const lifted = [];
	for (const bones of posed.values())
		for (const [bone, e] of bones)
			if (shows7(bone, e.written)) {
				lifted.push([bones, bone, e]);
				put7(bone, e.base);
			}
	// a save holds this for many frames: a bone a tick let go of or posed again meanwhile is no longer ours to put
	// back (the old pose would stay on it for good, as its rest)
	return () => {
		for (const [bones, bone, e] of lifted) if (bones.get(bone) === e && shows7(bone, e.base)) put7(bone, e.written);
	};
});

// the IK solve is 102 M7's (rig/constraintCore.js), a lazy chunk a page without a rig never fetches
/** @type {typeof import('../rig/constraintCore.js') | null} */
let solver = null;
let solverAsked = false;
/** start loading the shipped solver (once); resolves when api.ik can answer */
export function loadScriptIk() {
	if (solver) return Promise.resolve();
	solverAsked = true;
	return import('../rig/constraintCore.js').then(
		(m) => {
			solver = m;
		},
		() => {
			solverAsked = false;
		}
	);
}

/** plain nodes shaped like the rig, so the solver (which turns LIVE nodes) never touches the model @param {any} rig */
function scratchOf(rig) {
	if (rig.scratch) return rig.scratch;
	const root = new THREE.Object3D();
	root.matrixAutoUpdate = false;
	/** @type {any[]} */
	const nodes = rig.bones.map(() => new THREE.Object3D());
	rig.par.forEach((/** @type {number} */ p, /** @type {number} */ i) => {
		if (p >= 0) return void nodes[p].add(nodes[i]);
		const hold = new THREE.Object3D();
		const b = rig.base[i];
		hold.position.set(b[0], b[1], b[2]);
		hold.quaternion.set(b[3], b[4], b[5], b[6]);
		hold.scale.setScalar(b[7]);
		hold.add(nodes[i]);
		root.add(hold);
	});
	nodes.forEach((/** @type {any} */ n, /** @type {number} */ i) => {
		const r = rig.rest;
		n.position.set(r[i * 7], r[i * 7 + 1], r[i * 7 + 2]);
		n.quaternion.set(r[i * 7 + 3], r[i * 7 + 4], r[i * 7 + 5], r[i * 7 + 6]);
	});
	return (rig.scratch = { root, nodes });
}

const nums = (/** @type {any} */ a, /** @type {number} */ len) => Array.isArray(a) && a.length >= len && a.slice(0, len).every(finite);

/**
 * One IK chain for the guest: the chain's poses as the script left them go onto the scratch nodes,
 * constraintCore solves (two-bone with a pole for three bones, CCD for longer chains), the local
 * rotations come back. Exported for the unit suite.
 * @param {any} rig @param {any} job
 * @returns {{q: Record<number, number[]>, miss: number} | {error: string} | {wait: true}}
 */
export function solveScriptIk(rig, job) {
	if (!rig || !job || typeof job !== 'object') return { error: 'ik: this object has no bones' };
	if (!solver) {
		if (!solverAsked) void loadScriptIk();
		return { wait: true };
	}
	// what the guest sends is checked as if a script had written it by hand: sizes first, then every index
	const n = rig.bones.length;
	if (!Array.isArray(job.chain) || job.chain.length < 2 || job.chain.length > 32) return { error: 'ik: chain = 2 to 32 bones, root first' };
	/** @type {number[]} */
	const chain = job.chain;
	if (!chain.every((/** @type {any} */ i) => Number.isInteger(i) && i >= 0 && i < n)) return { error: 'ik: chain = 2 to 32 bones, root first' };
	for (let k = 1; k < chain.length; k++) if (rig.par[chain[k]] !== chain[k - 1]) return { error: 'ik: each bone of the chain is the child of the one before it' };
	if (!nums(job.target, 3) || !nums(job.root, 8)) return { error: 'ik: target = [x, y, z] in world space' };
	const loc = job.loc && typeof job.loc === 'object' ? job.loc : {};
	// the bones whose pose matters: the chain and everything it hangs from (bounded by the rig, never by the job)
	const need = [...chain];
	for (let i = rig.par[chain[0]], guard = 0; i >= 0 && guard <= n; i = rig.par[i], guard++) need.push(i);
	for (const i of need) if (!nums(loc[i], 7)) return { error: 'ik: missing the pose of a bone the chain hangs from' };
	const { root, nodes } = scratchOf(rig);
	const fromRest = job.fromRest !== false;
	const tip = chain[chain.length - 1];
	for (const i of need) {
		const v = loc[i];
		nodes[i].position.set(v[0], v[1], v[2]);
		const rest = fromRest && chain.includes(i) && i !== tip;
		if (rest) nodes[i].quaternion.set(rig.rest[i * 7 + 3], rig.rest[i * 7 + 4], rig.rest[i * 7 + 5], rig.rest[i * 7 + 6]);
		else nodes[i].quaternion.set(v[3], v[4], v[5], v[6]).normalize();
	}
	const r = job.root;
	root.matrix.compose(_p.set(r[0], r[1], r[2]), _q.set(r[3], r[4], r[5], r[6]).normalize(), _s.setScalar(r[7] || 1));
	root.matrixWorld.copy(root.matrix);
	for (const child of root.children) child.updateMatrixWorld(true);
	const target = new THREE.Vector3(job.target[0], job.target[1], job.target[2]);
	let miss;
	if (chain.length === 3 && job.solver !== 'ccd')
		miss = solver.solveTwoBone(nodes[chain[0]], nodes[chain[1]], nodes[chain[2]], target, nums(job.pole, 3) ? new THREE.Vector3(job.pole[0], job.pole[1], job.pole[2]) : null);
	else
		miss = solver.solveCcd(
			chain.slice(0, -1).map((/** @type {number} */ i) => nodes[i]),
			nodes[tip],
			target,
			Math.max(1, Math.min(32, Math.round(Number(job.iterations)) || 12))
		);
	/** @type {Record<number, number[]>} */
	const q = {};
	for (const i of chain.slice(0, -1)) q[i] = nodes[i].quaternion.toArray();
	return { q, miss };
}

const ops = {
	__proto__: null,
	/** 96 R2: the bones of the running script's object @param {number} have the rig id the guest already holds (-1 = none) */
	bones: (have) => {
		const rig = current ? rigOf(current) : null;
		if (!rig) return null;
		if (!solver && !solverAsked) void loadScriptIk(); // a script that reads bones will likely solve next
		/** @type {number[]} */
		const loc = [];
		for (const b of rig.bones) loc.push(b.position.x, b.position.y, b.position.z, b.quaternion.x, b.quaternion.y, b.quaternion.z, b.quaternion.w);
		const parent = current.parent;
		const pw = parent ? (parent.updateWorldMatrix(true, false), trsOf(parent.matrixWorld)) : [0, 0, 0, 0, 0, 0, 1, 1];
		if (have === rig.id) return { id: rig.id, loc, pw };
		return { id: rig.id, n: rig.n, par: rig.par, base: rig.base, rest: rig.rest, loc, pw };
	},
	/** 96 R2: solve one IK chain with the shipped solver @param {any} job */
	ik: (job) => {
		try {
			return solveScriptIk(current ? rigOf(current) : null, job);
		} catch (error) {
			return { error: String(/** @type {any} */ (error)?.message ?? error) };
		}
	},
	ud: () => (current ? userDataView(current.userData) : null),
	mat: () => (current ? materialView(current.material) : null),
	/** @param {string} name @param {any[]} args */
	api: (name, args) => {
		if (!currentApi) throw new Error('api is not available in this script');
		// the guest names the member: an OWN function of the api object only
		const fn = ownFunction(currentApi, name);
		if (!fn) throw new TypeError('api.' + String(name) + ' is not a function');
		return fn(...(Array.isArray(args) ? args : []));
	}
};

/** 116: the same ops for code that was not made here: every op and api name goes through its row in
 * capabilities.js; no row or a refuse row = refused, a `play` cap holds outside Play. */
/** @param {string} key */
function gate(key) {
	const verdict = verdictFor(key, true);
	if (verdict === 'refuse') throw new Error(refusalText(key.replace(/^script\./, '')));
	if (verdict === 'cap' && capOf(key) === CAPS.play && !foreignPlay()) throw new Error(key.replace(/^script\./, '') + ' works in Play only for code that was not made on this device');
}
/** @type {Record<string, (...args: any[]) => any>} */
const foreignOps = Object.assign(Object.create(null), {
	/** @param {number} have */
	bones: (have) => (gate('script.bones'), ops.bones(have)),
	/** @param {any} job */
	ik: (job) => (gate('script.ik'), ops.ik(job)),
	ud: () => (gate('script.ud'), ops.ud()),
	mat: () => (gate('script.mat'), ops.mat()),
	/** @param {string} name @param {any[]} args */
	api: (name, args) => {
		gate('script.api');
		gate('script.api.' + String(name));
		// 116: a kit's code reaches its own placed group: other objects are not found, a ray past them hits a
		// plain surface, and a spawn (which lands at the scene's top) is not available to it
		const item = runningKit();
		if (!item) return ops.api(name, args);
		if (name === 'spawn') throw new Error(refusalText('api.spawn'));
		// its own object's motion (the uuid the guest passes), or one inside its group: nothing else
		const target = Array.isArray(args) ? args[0] : null;
		if (name === 'motion' && !(current && target === current.uuid) && !inKitScope(item, target)) return null;
		const out = ops.api(name, args);
		if (name === 'object') return out && inKitScope(item, out) ? out : null;
		if (name === 'raycast' && out && typeof out === 'object' && !inKitScope(item, out)) return { point: out.point, distance: out.distance };
		// the surface under a point: outside the group it is a plain surface (no id, no name)
		const plain = (/** @type {any} */ g) => (g && typeof g === 'object' && !inKitScope(item, g) ? { height: g.height, point: g.point, normal: g.normal } : g);
		if (name === 'ground') return Array.isArray(out) ? out.map(plain) : plain(out);
		return out;
	}
});

/** LIB-01 (c): what the guest's `random()` starts from in the NEXT call: sessionSeed.nodeSeedOf(session seed,
 * node id), set by scriptRuntime before each run (a compiled function is shared by every node with that code,
 * so the seed rides the call, not the compile) */
let callSeed = 0;
/** @param {number} seed an unsigned 32-bit integer */
export function setScriptCallSeed(seed) {
	callSeed = seed >>> 0;
}

/** this frame's `elapsed` */
let elapsedValue = 0;

/** the scripts guest of a slot (null while the engine loads) @param {string} [slotKey] '' = made here */
function scriptGuest(slotKey = '') {
	const st = stateOf(slotKey);
	if (st.guest && !st.guest.disposed) {
		syncElapsed(st);
		return st.guest;
	}
	// boot-diet-191: the guest sources load with the engine (engine.js); null = still loading, as before
	const src = guestSources();
	const preludes = src ? [src.GUEST_MATH, src.GUEST_RIG, SCRIPT_PRELUDE] : [];
	st.guest = !src ? (sandboxNow(), null) : slotKey ? newForeignGuest(slotKey, foreignOps, preludes, undefined, { shared: true }) : newGuest(ops, preludes, { shared: true }); // one context per slot runs many scripts: sealed (LOCKDOWN_PRELUDE)
	if (!slotKey) guest = st.guest;
	st.sent.clear();
	st.elapsedSent = NaN;
	if (st.guest) syncElapsed(st);
	return st.guest;
}

/** @param {{guest: any, elapsedSent: number}} st once a frame at most, and only on a frame that runs a script */
function syncElapsed(st) {
	if (st.elapsedSent === elapsedValue) return;
	st.elapsedSent = elapsedValue;
	st.guest.callEntry('__setElapsed', elapsedValue);
}

/** 15+16: what a script reads as `elapsed` from now on (flowRuntime, once a frame) @param {number} seconds */
export function setScriptElapsed(seconds) {
	elapsedValue = seconds;
}

/** Is the guest ready (starts the load when it is not)? */
export function scriptSandboxReady() {
	return !!scriptGuest();
}

/**
 * Compile `body` (already loop-guarded) under `key` for one of scriptRuntime's shapes.
 * Returns '' on success, the compile error's text otherwise, or null while the engine loads.
 * @param {string} key @param {string} shape @param {string} body
 */
export function compileInGuest(key, shape, body, slotKey = '') {
	if (nestedTooDeep(body)) return 'InternalError: ' + TOO_DEEP;
	if (!slotKey && codeStopped(body)) return pausedText(body);
	const g = scriptGuest(slotKey);
	if (!g) return null;
	if (slotKey) slotOfId.set(key, slotKey);
	textOfId.set(key, body);
	g.running = body;
	return String(g.callEntry('__compile', key, shape, body) ?? '');
}

/** drop every compiled function (scriptRuntime's cache was cleared) */
export function forgetCompiled() {
	slotOfId.clear();
	textOfId.clear();
	if (guest?.disposed) guest = null;
	for (const st of states.values()) {
		st.sent.clear();
		if (st.guest?.disposed) st.guest = null; // its engine is gone: let its memory go too
		st.guest?.callEntry('__forgetAll');
	}
}

/** 116: the slot a compiled id runs in @param {string} key */
const slotOf = (key) => slotOfId.get(key) ?? '';

const ORDER_LIST = ['XYZ', 'YXZ', 'ZXY', 'ZYX', 'YZX', 'XZY'];

/** the per-call numbers __fx reads (see its comment for the layout) @param {any} object @param {number} time */
function numbersOf(object, time) {
	const p = object.position, r = object.rotation, s = object.scale, q = object.quaternion;
	let wp = p;
	if (object.getWorldPosition && object.parent) {
		const v = p.clone();
		object.getWorldPosition(v);
		wp = v;
	}
	return [p.x, p.y, p.z, r.x, r.y, r.z, Math.max(0, ORDER_LIST.indexOf(r.order)), s.x, s.y, s.z, q.x, q.y, q.z, q.w, object.visible ? 1 : 0, wp.x, wp.y, wp.z, time].join(',');
}

/** what each slot last sent the guest, so an unchanged base / data / name travels as '' (per guest: stateOf().sent)
 * @param {Map<string, string>} sent @param {string} slot @param {string} json */
function changedOrEmpty(sent, slot, json) {
	if (sent.get(slot) === json) return '';
	if (sent.size > 8192) sent.clear();
	sent.set(slot, json);
	return json;
}

/** a transform patch `mask,values…` back into applyObjectPatch's shape @param {string} text */
function transformFromText(text) {
	/** @type {Record<string, any>} */
	const p = {};
	if (!text) return p;
	const n = text.split(',').map(Number);
	const mask = n[0];
	let i = 1;
	if (mask & 1) p.p = [n[i++], n[i++], n[i++]];
	if (mask & 2) {
		p.r = [n[i++], n[i++], n[i++], ORDER_LIST[n[i++]]];
	}
	if (mask & 4) p.q = [n[i++], n[i++], n[i++], n[i++]];
	if (mask & 8) p.s = [n[i++], n[i++], n[i++]];
	if (mask & 16) p.v = n[i++] === 1;
	return p;
}

/** @param {any} target @param {any} arr @param {string[]} keys */
function setComponents(target, arr, keys) {
	if (!Array.isArray(arr)) return false;
	let changed = false;
	keys.forEach((k, i) => {
		if (finite(arr[i]) && target[k] !== arr[i]) {
			target[k] = arr[i];
			changed = true;
		}
	});
	return changed;
}

/** apply a guest patch to the real object — allowlisted fields, type-checked values @param {any} object @param {any} p */
export function applyObjectPatch(object, p) {
	if (!p || typeof p !== 'object') return;
	if (Array.isArray(p.p)) setComponents(object.position, p.p, ['x', 'y', 'z']);
	if (Array.isArray(p.r)) {
		const r = p.r;
		const order = ORDERS.has(r[3]) ? r[3] : object.rotation.order;
		object.rotation.set(finite(r[0]) ? r[0] : object.rotation.x, finite(r[1]) ? r[1] : object.rotation.y, finite(r[2]) ? r[2] : object.rotation.z, order);
	} else if (Array.isArray(p.q) && p.q.every(finite)) object.quaternion.set(p.q[0], p.q[1], p.q[2], p.q[3]).normalize();
	if (Array.isArray(p.s)) setComponents(object.scale, p.s, ['x', 'y', 'z']);
	if (typeof p.v === 'boolean') object.visible = p.v;
	if (p.ud && typeof p.ud === 'object' && object.userData) {
		for (const key of Object.keys(p.ud)) if (!BLOCKED_KEYS.has(key) && !LOCAL_KEYS.has(key)) object.userData[key] = p.ud[key];
	}
	if (Array.isArray(p.udDel) && object.userData) {
		for (const key of p.udDel) if (typeof key === 'string' && !BLOCKED_KEYS.has(key) && !LOCAL_KEYS.has(key)) delete object.userData[key];
	}
	// 96 R2: bone poses, only for THIS object's own bones (an index into its rig), finite numbers only;
	// the pose a bone had before the first write of this tick is its base (restoreScriptBones)
	if (Array.isArray(p.bn)) {
		const rig = rigs.get(object);
		let bones = posed.get(object);
		// at most one row per bone: a longer list is not something the guest's own patch writes
		for (let k = 0, max = rig ? Math.min(p.bn.length, rig.bones.length) : 0; k < max; k++) {
			const row = p.bn[k];
			const b = Array.isArray(row) && row.length === 8 && Number.isInteger(row[0]) ? rig.bones[row[0]] : null;
			if (!b || !row.every(finite)) continue;
			if (!bones) {
				if (posed.size > 512) restoreScriptBones();
				posed.set(object, (bones = new Map()));
			}
			let e = bones.get(b);
			if (!e) bones.set(b, (e = { base: pose7(b), written: [], staged: stageWrites }));
			e.staged = stageWrites;
			b.position.set(row[1], row[2], row[3]);
			b.quaternion.set(row[4], row[5], row[6], row[7]).normalize();
			e.written = pose7(b);
		}
	}
	const m = p.m;
	const material = object.material;
	if (m && typeof m === 'object' && material && !Array.isArray(material)) {
		if (material.color?.isColor) setComponents(material.color, m.color, ['r', 'g', 'b']);
		if (material.emissive?.isColor) setComponents(material.emissive, m.emissive, ['r', 'g', 'b']);
		if (finite(m.opacity)) material.opacity = Math.max(0, Math.min(1, m.opacity));
		for (const key of ['emissiveIntensity', 'roughness', 'metalness']) if (finite(m[key]) && key in material) material[key] = m[key];
		for (const key of ['wireframe', 'visible']) if (typeof m[key] === 'boolean') material[key] = m[key];
		// a render-program change: three must recompile the material
		if (typeof m.transparent === 'boolean' && material.transparent !== m.transparent) {
			material.transparent = m.transparent;
			material.needsUpdate = true;
		}
	}
}

/**
 * Run a compiled EFFECT (v1 or v2) on `object`.
 * @param {string} key @param {boolean} v2 @param {any} object @param {any} base @param {any} data
 * @param {number} time @param {any} [inputs] @param {any} [api]
 */
export function runEffectInGuest(key, v2, object, base, data, time, inputs, api) {
	const slotKey = slotOf(key);
	const g = scriptGuest(slotKey);
	if (!g) return undefined;
	const sent = stateOf(slotKey).sent;
	current = object && object.position ? object : null;
	currentApi = api ?? null;
	try {
		const uuid = current ? String(current.uuid ?? '') : '';
		const slots = ['m\u0000' + uuid, 'b\u0000' + key + '\u0000' + uuid, 'd\u0000' + key];
		const meta = current ? changedOrEmpty(sent, slots[0], JSON.stringify([String(current.name ?? ''), String(current.type ?? '')])) : '';
		let out;
		g.running = textOfId.get(key) ?? '';
		try {
			// one packed argument (U+0001 never appears raw in JSON or in a number list): every string
			// handed to the engine is an allocation, and this runs per object per frame
			out = g.callRaw('__fx', [
				key,
				uuid,
				[
					v2 ? '1' : '',
					meta,
					current ? numbersOf(current, time) : String(time),
					changedOrEmpty(sent, slots[1], JSON.stringify(base ?? null)),
					changedOrEmpty(sent, slots[2], JSON.stringify(data ?? null)),
					v2 && inputs != null ? JSON.stringify(inputs) : '',
					api ? '1' : '',
					String(callSeed)
				].join('\u0001')
			]);
		} catch (error) {
			// the guest may not have taken what we sent: send it whole next time
			for (const slot of slots) sent.delete(slot);
			throw error;
		}
		if (!out) return undefined;
		if (out.charCodeAt(0) !== 123) {
			if (current) applyObjectPatch(current, transformFromText(out));
			return undefined;
		}
		const full = g.decode(out);
		if (current) applyObjectPatch(current, { ...transformFromText(full?.t ?? ''), ...(full?.p ?? {}) });
		return full?.r;
	} finally {
		current = null;
		currentApi = null;
	}
}

/** a compiled VALUE script @param {string} key @param {any} inputs @param {number} time @param {any} [api] */
export function runValueInGuest(key, inputs, time, api) {
	const g = scriptGuest(slotOf(key));
	if (!g) return undefined;
	currentApi = api ?? null;
	g.running = textOfId.get(key) ?? '';
	try {
		return g.callEntry('__runValue', key, inputs ?? null, time, !!api, callSeed);
	} finally {
		currentApi = null;
	}
}

/** a compiled built-in "Player" body @param {string} key @param {any} settings @param {any} input @param {number} time */
export function runPlayerInGuest(key, settings, input, time) {
	const g = scriptGuest(slotOf(key));
	if (!g) return undefined;
	g.running = textOfId.get(key) ?? '';
	return g.callEntry('__runPlayer', key, settings ?? null, input ?? null, time, callSeed);
}

/** tests / debug: the guest itself (null until loaded) */
export function scriptGuestForTest() {
	return scriptGuest();
}

// ---- guest side ------------------------------------------------------------------------------
const SCRIPT_PRELUDE = String.raw`
(function () {
	'use strict';
	const B = __bridge;
	const RIG = __rig; // the globals of the preludes are gone once the context is locked (engine.js LOCKDOWN_PRELUDE)
	const { Vector3, Quaternion, Euler, Color, matOf, fin } = __guestMath;
	const SIG = {
		v1: ['object', 'base', 'data', 'time', 'params'],
		effect: ['object', 'base', 'data', 'time', 'params', 'inputs', 'dist', 'lerp', 'clamp', 'api'],
		value: ['inputs', 'time', 'dist', 'lerp', 'clamp', 'api'],
		player: ['settings', 'input', 'time', 'dist', 'lerp', 'clamp']
	};
	// scriptIO's SCRIPT_HELPERS, verbatim in behaviour
	const finite = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
	const pointOf = (p) => {
		if (Array.isArray(p)) return [finite(p[0]), finite(p[1]), finite(p[2])];
		if (p && Array.isArray(p.position)) return pointOf(p.position);
		if (p && typeof p === 'object' && 'x' in p) return [finite(p.x), finite(p.y), finite(p.z)];
		return [0, 0, 0];
	};
	const dist = (a, b) => {
		const p = pointOf(a), q = pointOf(b);
		return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
	};
	const lerp = (a, b, t) => a + (b - a) * t;
	const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), hi);
	// 96 union-2 (Q2, the read half): a member this build does not have is ONE typed error when called, so a script written
	// for a newer app gets the update notice (scriptRuntime API_NEWER), not "not a function". 'name' in api stays false.
	const missing = (k) => () => {
		const e = new Error('api.' + k + ' is not in this version of the app');
		e.name = 'ScriptApiMissing';
		throw e;
	};
	const api = Object.freeze({
		version: 3, // = scriptIO SCRIPT_API_VERSION (scriptApiVersion.test.js)
		object: (ref) => B.call('api', 'object', [ref && typeof ref === 'object' ? { uuid: ref.uuid } : ref]),
		raycast: (from, dir, max) => B.call('api', 'raycast', max === undefined ? [from, dir] : [from, dir, max]),
		keys: () => B.call('api', 'keys', []),
		spawn: (command) => B.call('api', 'spawn', [command]),
		// 2.0-n3c: reads of replicated state (a converted Random's id + reroll stamp)
		self: () => B.call('api', 'self', []),
		stamp: (input) => B.call('api', 'stamp', [input]),
		// 96 R2 (version 3): the bones of the object this effect runs on, and what a walk needs to know
		bone: (name) => RIG.bone(name),
		bones: () => RIG.names(),
		ik: (spec) => RIG.ik(spec),
		// one point -> one answer; a list of points -> a list, in ONE crossing (a walk asks for a dozen a frame)
		ground: (point, max) => B.call('api', 'ground', max === undefined ? [point, RIG.uuid()] : [point, RIG.uuid(), max]),
		motion: () => B.call('api', 'motion', [RIG.uuid()])
	});
	const guarded = new Proxy(api, { get: (t, k) => (typeof k === 'symbol' || k in t || k === 'then' || k === 'toJSON' ? t[k] : missing(k)) });

	// LIB-01 (c): random() / random(key), the ONLY random source scene code has. A pure function of the
	// node's seed (the session seed + the node id, hashed by the host: sessionSeed.nodeSeedOf), the object an
	// effect runs on, and either the call index within this run or the key. No state survives a run, so a
	// late joiner and a reloaded save roll what everyone else rolls.
	//   random()     the next number of this run's stream (mulberry32): the same numbers every frame
	//   random(key)  one number per key (read as text): random(Math.floor(time / 2)) rolls every 2 s
	// CHANGING ANY CONSTANT HERE CHANGES EVERY ROLL IN EVERY SAVE (sandboxRandom.test.js pins the values).
	let rSeed = 0, rUuid = '', rBase = -1, rCalls = 0;
	const fnv = (h, s) => {
		for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
		return h >>> 0;
	};
	const mulberry = (a) => {
		a = (a + 0x6d2b79f5) | 0;
		let t = Math.imul(a ^ (a >>> 15), a | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
	const seedRun = (seed, uuid) => {
		rSeed = seed >>> 0;
		rUuid = uuid || '';
		rBase = -1;
		rCalls = 0;
	};
	const random = (key) => {
		if (rBase < 0) rBase = rUuid ? fnv(rSeed ^ 0x9e3779b9, rUuid) : rSeed;
		if (key === undefined) return mulberry(rBase + Math.imul(rCalls++, 0x6d2b79f5));
		return mulberry(fnv(rBase ^ 0x811c9dc5, String(key)));
	};
	Object.defineProperty(globalThis, 'random', { value: random, writable: false, configurable: false });

	const fns = new Map();
	const def = (name, fn) => Object.defineProperty(globalThis, name, { value: (json) => B.encode(fn(...B.decode(json))) });
	def('__compile', (key, shape, body) => {
		try {
			fns.set(key, new Function(...SIG[shape], body));
			return '';
		} catch (error) {
			return String(error);
		}
	});
	def('__forgetAll', () => {
		fns.clear();
		baseCache.clear();
		dataCache.clear();
		views.clear();
		return true;
	});

	const Z = new Vector3(0, 0, 1), X = new Vector3(1, 0, 0), Y = new Vector3(0, 1, 0);
	const ORD = ['XYZ', 'YXZ', 'ZXY', 'ZYX', 'YZX', 'XZY'];
	const same = (x, y) => x === y || (x !== x && y !== y);
	// the methods every view shares (one prototype, so a call builds no closures)
	const VIEW = {
		isObject3D: true,
		rotateOnAxis(axis, angle) {
			const q = new Quaternion().setFromEuler(this.rotation).multiply(new Quaternion().setFromAxisAngle(axis, angle));
			this.quaternion.copy(q);
			this.rotation.setFromQuaternion(q);
			return this;
		},
		rotateX(a) { return this.rotateOnAxis(X, a); },
		rotateY(a) { return this.rotateOnAxis(Y, a); },
		rotateZ(a) { return this.rotateOnAxis(Z, a); },
		translateOnAxis(axis, d) {
			const v = axis.clone().applyQuaternion(new Quaternion().setFromEuler(this.rotation));
			this.position.addScaledVector(v, d);
			return this;
		},
		translateX(d) { return this.translateOnAxis(X, d); },
		translateY(d) { return this.translateOnAxis(Y, d); },
		translateZ(d) { return this.translateOnAxis(Z, d); },
		lookAt(x, y, z) {
			const t = x && typeof x === 'object' ? new Vector3(x.x, x.y, x.z) : new Vector3(x, y, z);
			const zAxis = t.sub(this.position);
			if (zAxis.lengthSq() === 0) zAxis.z = 1;
			zAxis.normalize();
			let xAxis = new Vector3().crossVectors(this.up, zAxis);
			if (xAxis.lengthSq() === 0) {
				zAxis.x += Math.abs(this.up.z) === 1 ? 0.0001 : 0;
				zAxis.z += Math.abs(this.up.z) === 1 ? 0 : 0.0001;
				zAxis.normalize();
				xAxis = new Vector3().crossVectors(this.up, zAxis);
			}
			xAxis.normalize();
			const yAxis = new Vector3().crossVectors(zAxis, xAxis);
			const q = new Quaternion().setFromRotationMatrix([xAxis.x, yAxis.x, zAxis.x, xAxis.y, yAxis.y, zAxis.y, xAxis.z, yAxis.z, zAxis.z]);
			this.quaternion.copy(q);
			this.rotation.setFromQuaternion(q);
			return this;
		},
		getWorldPosition(target) {
			const v = target || new Vector3();
			const n = this.__n;
			return v.set(+n[15] + this.position.x - +n[0], +n[16] + this.position.y - +n[1], +n[17] + this.position.z - +n[2]);
		},
		getWorldQuaternion(target) { return (target || new Quaternion()).setFromEuler(this.rotation); },
		updateMatrix() {},
		updateMatrixWorld() {},
		updateWorldMatrix() {},
		get userData() {
			if (this.__ud === null) {
				this.__ud = B.call('ud') || {};
				this.__udJson = {};
				for (const k of Object.keys(this.__ud)) this.__udJson[k] = JSON.stringify(this.__ud[k]);
			}
			return this.__ud;
		},
		get material() {
			if (this.__mat === null) {
				const m = B.call('mat');
				if (!m) return (this.__mat = undefined);
				this.__matJson = JSON.stringify(m);
				const mat = { ...m };
				if (m.color) mat.color = new Color().setRGB(m.color[0], m.color[1], m.color[2]);
				if (m.emissive) mat.emissive = new Color().setRGB(m.emissive[0], m.emissive[1], m.emissive[2]);
				this.__mat = mat;
			}
			return this.__mat;
		}
	};
	// what scene code is handed without a global naming it: frozen with the rest when the context is locked
	const LX = globalThis.__lockdownExtra;
	if (LX) {
		LX.protos.push(VIEW);
		LX.roots.push(X, Y, Z, ORD, SIG, dist, lerp, clamp, api, guarded, random);
	}
	const hidden = (o, k, v) => Object.defineProperty(o, k, { value: v, writable: true, enumerable: false });
	const fixed = (o, k, v) => Object.defineProperty(o, k, { value: v, enumerable: true });
	// ONE view per object, kept across frames the way the live object was (a script that keeps a
	// reference, or sets its own field on it, sees it next frame); position/rotation/scale/quaternion
	// are not replaceable, as on three's Object3D, so updating them in place is safe
	const views = new Map();
	function viewFor(uuid) {
		let v = views.get(uuid);
		if (v) return v;
		if (views.size > 4096) views.clear();
		v = Object.create(VIEW);
		fixed(v, 'uuid', uuid);
		fixed(v, 'position', new Vector3());
		fixed(v, 'rotation', new Euler());
		fixed(v, 'scale', new Vector3(1, 1, 1));
		fixed(v, 'quaternion', new Quaternion());
		fixed(v, 'up', new Vector3(0, 1, 0));
		v.name = '';
		v.type = '';
		v.visible = true;
		for (const k of ['__n', '__ud', '__udJson', '__mat', '__matJson']) hidden(v, k, null);
		views.set(uuid, v);
		return v;
	}
	/** the changed transform as "mask,values…" (1 position, 2 rotation, 4 quaternion, 8 scale, 16 visible) */
	function transformPatch(v) {
		const n = v.__n;
		const p = v.position, r = v.rotation, s = v.scale, q = v.quaternion;
		let mask = 0;
		const out = [];
		if (!same(p.x, +n[0]) || !same(p.y, +n[1]) || !same(p.z, +n[2])) { mask |= 1; out.push(p.x, p.y, p.z); }
		const order = ORD.indexOf(r.order);
		if (!same(r.x, +n[3]) || !same(r.y, +n[4]) || !same(r.z, +n[5]) || order !== +n[6]) { mask |= 2; out.push(r.x, r.y, r.z, order); }
		else if (!same(q.x, +n[10]) || !same(q.y, +n[11]) || !same(q.z, +n[12]) || !same(q.w, +n[13])) { mask |= 4; out.push(q.x, q.y, q.z, q.w); }
		if (!same(s.x, +n[7]) || !same(s.y, +n[8]) || !same(s.z, +n[9])) { mask |= 8; out.push(s.x, s.y, s.z); }
		if (!!v.visible !== (n[14] === '1')) { mask |= 16; out.push(v.visible ? 1 : 0); }
		return mask ? mask + ',' + out.join(',') : '';
	}
	/** userData / material changes, only when the script touched them */
	function extraPatch(v, p) {
		const ud = v.__ud;
		if (ud) {
			const changed = {};
			let any = false;
			for (const k of Object.keys(ud)) {
				const j = JSON.stringify(ud[k]);
				if (j !== v.__udJson[k]) { changed[k] = ud[k]; any = true; }
			}
			if (any) p.ud = changed;
			const gone = Object.keys(v.__udJson).filter((k) => !(k in ud));
			if (gone.length) p.udDel = gone;
		}
		const mat = v.__mat;
		if (mat) {
			const now = {};
			for (const k of Object.keys(mat)) {
				const x = mat[k];
				now[k] = x && x.isColor ? [x.r, x.g, x.b] : x;
			}
			if (JSON.stringify(now) !== v.__matJson) p.m = now;
		}
		return p;
	}

	const fnOf = (key) => {
		const fn = fns.get(key);
		if (!fn) throw new Error('Script could not be compiled');
		return fn;
	};
	// base / data arrive as JSON only when they changed since the last call for this slot ('' = same)
	const baseCache = new Map(), dataCache = new Map();
	const cached = (map, slot, json) => {
		if (json === '') return map.get(slot);
		const v = JSON.parse(json);
		if (map.size > 4096) map.clear();
		map.set(slot, v);
		return v;
	};
	/**
	 * one effect call: key, uuid ('' = no object), then v2 meta nums base data inputs api joined by
	 * U+0001. nums = position(3) rotation(3) order rotation-order-index(1) scale(3)
	 * quaternion(4) visible(1) world-position(3) time(1); meta = JSON [name, type] or '' (same).
	 * Returns '' (nothing changed), a transform patch, or '{…}' JSON {v: {t, p, r}} when there is a
	 * result or a userData / material change.
	 */
	Object.defineProperty(globalThis, '__fx', {
		value: (key, uuid, packed) => {
			const [v2, meta, nums, baseJ, dataJ, inputsJ, withApi, seed] = packed.split('\u0001');
			const fn = fnOf(key);
			seedRun(+seed, uuid);
			let object = null;
			let n = null;
			if (uuid) {
				object = viewFor(uuid);
				n = nums.split(',');
				if (meta) {
					const m = JSON.parse(meta);
					object.name = m[0];
					object.type = m[1];
				}
				object.__n = n;
				object.__ud = null;
				object.__mat = null;
				object.position.set(+n[0], +n[1], +n[2]);
				object.rotation.set(+n[3], +n[4], +n[5], ORD[+n[6]] || 'XYZ');
				object.scale.set(+n[7], +n[8], +n[9]);
				object.quaternion.set(+n[10], +n[11], +n[12], +n[13]);
				object.visible = n[14] === '1';
			} else n = nums.split(',');
			const time = +n[n.length - 1];
			const base = cached(baseCache, key + '\u0000' + uuid, baseJ);
			const shared = cached(dataCache, key, dataJ);
			// a fresh top level per call, as resolveInputs built one per frame
			const data = shared && typeof shared === 'object' && !Array.isArray(shared) ? Object.assign({}, shared) : shared;
			// 96 R2: the bones this call may reach are this object's; a script that throws keeps none of its pose
			RIG.begin(uuid, object);
			let result, bn;
			try {
				result = v2
					? fn(object, base, data, time, data, inputsJ ? JSON.parse(inputsJ) : undefined, dist, lerp, clamp, withApi ? guarded : undefined)
					: fn(object, base, data, time, data);
				bn = RIG.patch();
			} finally {
				RIG.drop();
			}
			const t = object ? transformPatch(object) : '';
			const extra = object ? extraPatch(object, {}) : {};
			if (bn) extra.bn = bn;
			if (result === undefined && !extra.ud && !extra.udDel && !extra.m && !extra.bn) return t;
			// a value of any depth: the bounded writer (engine.js); plain numbers and text skip it
			return typeof result === 'object' && result !== null ? B.text({ t, p: extra, r: result }) : JSON.stringify({ v: { t, p: extra, r: result } });
		}
	});
	// a global and not a parameter: a parameter would make an old script's own \`const elapsed\` a syntax error
	// (read through a getter the prelude owns: one script cannot change what the others read)
	let elapsedNow = 0;
	Object.defineProperty(globalThis, 'elapsed', { get: () => elapsedNow, enumerable: true });
	def('__setElapsed', (seconds) => {
		elapsedNow = +seconds;
	});
	def('__runValue', (key, inputs, time, withApi, seed) => {
		const fn = fnOf(key);
		seedRun(+seed, '');
		return fn(inputs, time, dist, lerp, clamp, withApi ? guarded : undefined);
	});
	def('__runPlayer', (key, settings, input, time, seed) => {
		const fn = fnOf(key);
		seedRun(+seed, '');
		return fn(settings, input, time, dist, lerp, clamp);
	});
})();
`;
