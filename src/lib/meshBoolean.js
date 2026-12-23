import * as THREE from 'three';
import { get } from 'svelte/store';
import { objectsGroup, lockedObjects } from '../stores/sceneStore';
import { showToast, showInfoToast, dismissToastById } from '../stores/appStore';
import { beginHistoryBatch, endHistoryBatch, historyBatchOpen } from './history';
import {
	readTriangles,
	trisToPositions,
	trisToGroups,
	trisToUVs,
	commitMeshGeoTriple,
	faceEditObject
} from './faceEdit';
import { editingObject } from './meshEdit';
import { readStoredFaces, readStoredEdges } from './meshTopology';
import { deleteObjectsByUuid } from './objectActions';
import {
	booleanGeometry, openEdgeCount, weldScaleOf, resultSlots, slotOrder, sameLook, booleanBackend,
	packOperand, unpackOperand, BOOLEAN_STEPS
} from './meshBooleanCore';
import { commitMaterialList, materialsOf, cloneSlotMaterial } from './materialsHandler';
import { subdivRefusal } from './subdivProp'; // fw-mesh-features
// re-exported for the e2e debug hook (the suite measures results with the same rule)
export { openEdgeCount } from './meshBooleanCore';
// plan 99 K7, build files (ceiling 900): the module API (sdk/backends.js), the Modules window and the AI's module
// question (ai/showTool.js) reach the boolean core and officialOffer.js THROUGH this file, so both stay inside
// this file's build chunk instead of two chunks of their own
export { registerBooleanBackend } from './meshBooleanCore';
export { officialModulesAuto, aiOfferStep, AI_MODULE_WORDS, appOfferDeps, offerOfficialModule } from './officialOffer'; // 116: the kit install offer reuses this chunk
// and Convert to mesh (objectActions loads it through here on first use), for the same reason
export { convertToMesh } from './convertToMesh.js';
import { offerOfficialModule, appOfferDeps as offerDeps } from './officialOffer';
import { canEditObject, warnViewerReadOnly } from './objectPermissions';

// B10 (36-mesh-ops): CSG BOOLEANS — union / subtract / intersect two meshes with
// three-bvh-csg, as a ONE-SHOT: the first object's geometry becomes the result
// and the second (the "cutter") is removed unless kept.
//
// Replication adds NOTHING to the wire. The result is an ordinary geometry
// snapshot on the target — `commitMeshGeoTriple`, the same `meshgeo` message
// (raw Float32 positions + uvs) every mesh edit already sends, so peers apply
// the result instead of re-running the CSG (the library is not guaranteed to be
// bit-identical across machines, and a geometry snapshot is). The cutter goes
// through the normal delete path. Both ride ONE history batch: Ctrl+Z gives
// back the original shape AND the cutter in one step.
//
// three-bvh-csg is LAZY-loaded: it is ~1.4 MB unpacked and only this action
// needs it, so it never touches the editor's first load.
//
// Materials (wave decision Q9): every result triangle knows which input it came
// from. A triangle of the TARGET keeps the slot it had; a triangle of the CUTTER
// (the cut walls of a Subtract, the cutter's side of a Union or Intersect) wears
// the CUTTER's material: a target slot with the same look is reused, else the
// cutter's material is added as a new slot of the target (`materials` message,
// same undo step). Limits, said in the toasts and the docs: the inputs should
// be CLOSED meshes — the library still answers for open ones, but the result
// then has holes, and the toast reports how many open edges came out.

/** @typedef {import('./meshBooleanCore').BooleanOp} BooleanOp */

/** @type {Promise<any> | null} */
let csgModule = null;
function loadCsg() {
	csgModule ??= import('three-bvh-csg');
	return csgModule;
}

const LABEL = { union: 'Union', subtract: 'Subtract', intersect: 'Intersect' };

/**
 * Boolean two scene meshes: `targetUuid` takes the result, `cutterUuid` is
 * removed (unless `keepCutter`). ONE undo step; replicated as a meshgeo
 * snapshot + a delete. Refuses (with a toast saying why) for non-meshes,
 * locked or read-only objects, an object in a mesh-edit session, an empty
 * result, and a result past the sync size cap.
 * @param {string} targetUuid @param {string} cutterUuid @param {BooleanOp} op
 * @param {{keepCutter?: boolean}} [options]
 * @returns {Promise<boolean>}
 */
export async function booleanObjects(targetUuid, cutterUuid, op, options = {}) {
	await offerBooleanModule();
	const r = await booleanObjectsResult(targetUuid, cutterUuid, op, options);
	if (r.ok) showToast(r.note);
	else if (r.error === VIEWER) warnViewerReadOnly();
	else if (r.error) showToast(r.error);
	return r.ok;
}

const VIEWER = 'You can look but not edit here (a viewer)';

/** the official module that brings the robust boolean engine (modules repo: modules/mesh-booleans) */
export const BOOLEAN_MODULE_ID = 'mesh-booleans';
/** what the question says about it; the table in the build holds name, version and digest only */
const BOOLEAN_MODULE_ABOUT = { need: 'Booleans need it.', bytes: 0.7 * 1024 * 1024, license: 'Apache-2.0' };

/**
 * Plan 99 K7: the person's own boolean offers the Mesh booleans module when no engine is registered (asked once
 * per page, or loaded without a question when Modules says Always). Whatever the answer, the boolean then runs:
 * with the module's engine when it is there, with the built-in library when not. Only the person's path asks:
 * `booleanObjectsResult` (the AI's edit_shape) never opens this question.
 */
async function offerBooleanModule() {
	if (booleanBackend()) return;
	try {
		const result = await offerOfficialModule(BOOLEAN_MODULE_ID, BOOLEAN_MODULE_ABOUT, await offerDeps());
		if (result !== 'loaded' && result !== 'ready') return;
		await booleanEngineReady();
	} catch (error) {
		console.log('boolean: the module offer failed, built-in library', error);
	}
}

/** the module registers its engine in an async step of its setup: give it a moment (5 s at most)
 * @returns {Promise<boolean>} is a module's engine there */
export async function booleanEngineReady() {
	const until = Date.now() + 5000;
	while (!booleanBackend() && Date.now() < until) await new Promise((r) => setTimeout(r, 50));
	return !!booleanBackend();
}

/** is a module's boolean engine registered now */
export const hasBooleanEngine = () => !!booleanBackend();

/**
 * 107b-small (S1): booleanObjects with its answer in words instead of a toast (the agent's edit_shape boolean): the
 * same checks, the same commit, the same ONE undo step; inside a batch that is already open (an agent call) it adds
 * to that batch instead of flushing it.
 * @param {string} targetUuid @param {string} cutterUuid @param {BooleanOp} op @param {{keepCutter?: boolean}} [options]
 * @returns {Promise<{ok: true, note: string, triangles: number, openEdges: number, slots: number, addedSlots: number, engine: 'module' | 'built-in', warnings?: string[]} | {ok: false, error: string}>}
 */
export async function booleanObjectsResult(targetUuid, cutterUuid, op, options = {}) {
	const first = booleanOperands(targetUuid, cutterUuid, options);
	if (!first.ok) return first;
	const { target, cutter } = first;
	if (running) return { ok: false, error: 'A boolean is still running. Wait for it, or cancel it' };
	running = true;
	try {
		return await booleanRun(target, cutter, targetUuid, cutterUuid, op, options);
	} finally {
		running = false;
	}
}

/** one boolean at a time: a second one would cut shapes the first is about to replace */
let running = false;

/** the progress chip's toast id (e2e reads it) */
export const BOOLEAN_CHIP = 'boolean-progress';
/** a worker cut is stopped after this long (under the AI call's own 155 s wait) */
const BOOLEAN_MAX_MS = 120000;
/** a worker that broke mid-cut (often out of memory on a huge mesh) hands the cut to this thread only when the two
 * shapes together stay under this many triangles: a bigger cut here has no deadline and no Cancel and would freeze the page */
export const MAIN_FALLBACK_MAX_TRIS = 50000;
/** a boolean faster than this shows no chip */
const CHIP_AFTER_MS = 400;
/** test seam: how the last boolean ran ('worker' | 'main') */
export let lastBooleanThread = '';

/**
 * Plan 99 K7: the built-in boolean on the mesh worker (meshSession.worker.js `boolean`), with a progress chip and
 * Cancel. Null = run it here instead (no Worker, or the worker failed: the main thread answers as it always did).
 * @param {any} target @param {any} cutter @param {BooleanOp} op
 * @returns {Promise<{geometry: THREE.BufferGeometry} | {cancelled: true} | {late: true} | {failed: string} | {broke: string} | null>}
 */
async function booleanOnWorker(target, cutter, op) {
	const a = packOperand(target.geometry);
	const b = packOperand(cutter.geometry);
	if (!a || !b) return null;
	const stop = new AbortController();
	// a deadline: a cut that never ends would hold `running` (and an AI call) for good; before the worker it froze the page
	let late = false;
	const deadline = setTimeout(() => {
		late = true;
		stop.abort();
	}, BOOLEAN_MAX_MS);
	let shown = false;
	const chip = (/** @type {number} */ done) => {
		shown = true;
		const step = BOOLEAN_STEPS[Math.min(done, BOOLEAN_STEPS.length - 1)];
		showInfoToast(BOOLEAN_CHIP, `${LABEL[op]} is working: ${step} (${Math.min(done + 1, BOOLEAN_STEPS.length)} of ${BOOLEAN_STEPS.length})`, [{ label: 'Cancel', action: () => stop.abort() }], undefined, true);
	};
	let done = 0;
	const timer = setTimeout(() => chip(done), CHIP_AFTER_MS);
	try {
		const { runSessionJob } = await import('./meshSession.js');
		const job = { a, matrixA: target.matrixWorld.toArray(), b, matrixB: cutter.matrixWorld.toArray(), op };
		const out = await runSessionJob({ type: 'boolean', job }, {
			signal: stop.signal,
			onProgress: (d) => {
				done = d;
				if (shown) chip(done);
			}
		});
		if (out?.cancelled) return late ? { late: true } : { cancelled: true };
		// the library itself threw on these shapes: it would throw here too (and freeze the page while it did)
		if (out?.failed) return { failed: String(out.error) };
		if (!out?.boolean?.attributes?.position) {
			// null = no Worker here (or it could not start): this thread cuts, as before the worker. A worker that
			// started and then broke is told apart: the caller decides whether this thread may try the same shapes
			if (out) {
				console.log('boolean: the worker did not answer', out?.error);
				return { broke: String(out?.error ?? 'no answer') };
			}
			return null;
		}
		const geometry = unpackOperand(out.boolean);
		geometry.userData.boolean = out.boolean.boolean;
		return { geometry };
	} catch (error) {
		// the worker path itself failed (its code did not load): the caller's size rule decides, as for a broken worker
		console.log('boolean: the worker path failed', error);
		return { broke: String(error) };
	} finally {
		clearTimeout(timer);
		clearTimeout(deadline);
		if (shown) dismissToastById(BOOLEAN_CHIP);
	}
}

/**
 * May this boolean run, right now? The two meshes, or why not. Asked before the cut AND again after it (plan 99 K7:
 * the cut can take seconds on a worker, and the scene keeps living meanwhile).
 * @param {string} targetUuid @param {string} cutterUuid @param {{keepCutter?: boolean}} options
 * @returns {{ok: true, target: any, cutter: any} | {ok: false, error: string}}
 */
function booleanOperands(targetUuid, cutterUuid, options) {
	const group = get(objectsGroup);
	const target = group?.getObjectByProperty('uuid', targetUuid);
	const cutter = group?.getObjectByProperty('uuid', cutterUuid);
	if (!target?.geometry?.attributes?.position || !cutter?.geometry?.attributes?.position) {
		return { ok: false, error: 'Boolean needs two MESH objects (ungroup a group first, or Convert to mesh)' };
	}
	if (targetUuid === cutterUuid) return { ok: false, error: 'Boolean needs two different objects' };
	// fw-mesh-features: a boolean cuts the CAGE, which would not be what the person sees
	const subdivWhy = subdivRefusal(target) ?? subdivRefusal(cutter);
	if (subdivWhy) return { ok: false, error: subdivWhy };
	const locks = get(lockedObjects);
	if (locks.some((lock) => lock[1] === targetUuid || lock[1] === cutterUuid)) {
		return { ok: false, error: 'One of those objects is locked by another peer' };
	}
	if (!canEditObject(target) || (!options.keepCutter && !canEditObject(cutter))) {
		return { ok: false, error: VIEWER };
	}
	const editing = [get(faceEditObject), get(editingObject)];
	if (editing.includes(targetUuid) || editing.includes(cutterUuid)) {
		return { ok: false, error: 'Finish the mesh edit first (Done), then run the boolean' };
	}
	return { ok: true, target, cutter };
}

/** triangles in a geometry, indexed or not @param {any} g */
function triangleCount(g) {
	const count = g?.index ? g.index.count : (g?.attributes?.position?.count ?? 0);
	return Math.floor(count / 3);
}

/**
 * @param {any} target @param {any} cutter @param {string} targetUuid @param {string} cutterUuid @param {BooleanOp} op @param {{keepCutter?: boolean}} options
 * @returns {Promise<any>}
 */
async function booleanRun(target, cutter, targetUuid, cutterUuid, op, options) {
	let csg;
	try {
		csg = await loadCsg();
	} catch (error) {
		console.log('three-bvh-csg failed to load', error);
		return { ok: false, error: 'The boolean tool could not load. Check the connection and try again' };
	}
	// plan 99 K7: a loaded boolean backend (the Mesh booleans module) supplies the evaluate step; one that cannot
	// start leaves the built-in library to answer, as before it existed
	/** @type {import('./meshBooleanCore').BooleanEngine | null} */
	let engine = null;
	const backend = booleanBackend();
	if (backend) {
		try {
			const loaded = await backend.load();
			if (typeof loaded === 'function') engine = loaded;
		} catch (error) {
			console.log('boolean: the module engine could not start, built-in library', error);
		}
	}
	// the library and the module loaded over awaits: the scene lived on meanwhile, so the cut is asked again here
	// (a removed, locked or now-edited shape, or a role taken away, stops it before anything is cut)
	const live = booleanOperands(targetUuid, cutterUuid, options);
	if (!live.ok) return live;
	if (live.target !== target || live.cutter !== cutter) return { ok: false, error: 'The shapes changed while the boolean ran. Run it again' };
	target.updateMatrixWorld(true);
	cutter.updateMatrixWorld(true);
	/** @type {THREE.BufferGeometry | null} */
	let result = null;
	// plan 99 K7: the built-in library cuts on the mesh worker; a module engine is a function of this thread and
	// runs here, as does everything when there is no worker
	if (!engine) {
		// what the cut was asked about: the two objects, every attribute it reads, their places, and whose undo step is open
		const stamp = (/** @type {any} */ g) => ['position', 'normal', 'uv', 'color'].map((n) => g.attributes[n]?.version ?? -1).join() + '|' + (g.index?.version ?? -1);
		const was = { tg: target.geometry, cg: cutter.geometry, ts: stamp(target.geometry), cs: stamp(cutter.geometry), tm: target.matrixWorld.clone(), cm: cutter.matrixWorld.clone(), batch: historyBatchOpen() };
		const off = await booleanOnWorker(target, cutter, op);
		if (off && 'cancelled' in off) return { ok: false, error: `${LABEL[op]} cancelled` };
		if (off && 'late' in off) return { ok: false, error: `${LABEL[op]} took too long and was stopped. Try simpler shapes` };
		if (off && 'failed' in off) {
			console.log('boolean failed', off.failed);
			return { ok: false, error: 'The boolean failed on these shapes. Try closed meshes (no holes)' };
		}
		if (off && 'broke' in off && triangleCount(target.geometry) + triangleCount(cutter.geometry) > MAIN_FALLBACK_MAX_TRIS) {
			return { ok: false, error: `${LABEL[op]} stopped: these shapes are too big to cut on this device. Try simpler shapes` };
		}
		// the scene lived on while the worker had the job (also when it gave no answer and this thread cuts instead):
		// the same checks again, the same shapes in the same places, the same undo step
		const again = booleanOperands(targetUuid, cutterUuid, options);
		if (!again.ok) {
			if (off && 'geometry' in off) off.geometry.dispose();
			return again;
		}
		again.target.updateMatrixWorld(true);
		again.cutter.updateMatrixWorld(true);
		const same = again.target === target && again.cutter === cutter && target.geometry === was.tg && cutter.geometry === was.cg &&
			stamp(target.geometry) === was.ts && stamp(cutter.geometry) === was.cs &&
			target.matrixWorld.equals(was.tm) && cutter.matrixWorld.equals(was.cm) && historyBatchOpen() === was.batch;
		if (!same) {
			if (off && 'geometry' in off) off.geometry.dispose();
			return { ok: false, error: 'The shapes changed while the boolean ran. Run it again' };
		}
		if (off && 'geometry' in off) {
			result = off.geometry;
			lastBooleanThread = 'worker';
		}
	}
	if (!result) {
		try {
			result = booleanGeometry(csg, target.geometry, target.matrixWorld, cutter.geometry, cutter.matrixWorld, op, engine);
			lastBooleanThread = 'main';
		} catch (error) {
			console.log('boolean failed', error);
			return { ok: false, error: 'The boolean failed on these shapes. Try closed meshes (no holes)' };
		}
	}
	const inputTris = readTriangles(target.geometry);
	let tris = readTriangles(result);
	// DESIGN K-attr (BUG-C9): the result's colours (the target's, carried through the boolean), corner for corner
	let resultColors = result.getAttribute('color')?.array ?? null;
	/** @type {{source?: Int32Array | null, notes?: string[], engine?: string}} K14: per-triangle sources + what the guards did */
	const info = result.userData?.boolean ?? {};
	result.dispose();
	// Q9: the slot of every result triangle. Target triangles keep theirs (a one-material target is all slot 0,
	// whatever groups its primitive ships); cutter triangles take the target slot that holds the cutter's material
	const targetMats = materialsOf(target);
	const cutterMats = materialsOf(cutter);
	/** @type {any[]} the cutter materials that become NEW slots of the target, in slot order */
	const addedMats = [];
	if (info.source && info.source.length === tris.length && targetMats.length && cutterMats.length) {
		const cutterTris = readTriangles(cutter.geometry);
		const manyT = targetMats.length > 1;
		const manyC = cutterMats.length > 1;
		/** @type {Map<number, number>} cutter slot -> target slot */
		const seat = new Map();
		const seatOf = (/** @type {number} */ c) => {
			let at = seat.get(c);
			if (at !== undefined) return at;
			const m = cutterMats[c] ?? cutterMats[0];
			at = targetMats.findIndex((t) => sameLook(t, m));
			if (at < 0) {
				let added = addedMats.findIndex((t) => sameLook(t, m));
				if (added < 0) added = addedMats.push(m) - 1;
				at = targetMats.length + added;
			}
			seat.set(c, at);
			return at;
		};
		const mi = resultSlots(
			info.source,
			(t) => (manyT ? Math.min(inputTris[t]?.mi || 0, targetMats.length - 1) : 0),
			(t) => seatOf(manyC ? Math.min(cutterTris[t]?.mi || 0, cutterMats.length - 1) : 0)
		);
		// three draws a slot list group by group: the triangles go in slot order (stable), so a slot is ONE group
		const order = slotOrder(mi);
		if (order) {
			const src = info.source;
			const size = resultColors ? resultColors.length / (tris.length * 3) : 0;
			const colors = resultColors ? resultColors.slice() : null;
			const old = tris;
			tris = order.map((from, to) => {
				if (colors && resultColors) colors.set(resultColors.subarray(from * 3 * size, (from + 1) * 3 * size), to * 3 * size);
				return old[from];
			});
			info.source = Int32Array.from(order, (from) => src[from]);
			order.forEach((from, to) => (tris[to].mi = mi[from]));
			if (colors) resultColors = colors;
		} else tris.forEach((t, i) => (t.mi = mi[i]));
	} else for (const t of tris) t.mi = 0; // no sources (should not happen): everything on the first slot, as before Q9
	if (!tris.length) {
		return {
			ok: false,
			error: op === 'intersect' ? 'Nothing left: the two objects do not overlap' : 'Nothing left: the second object swallows the first'
		};
	}
	const before = {
		positions: trisToPositions(inputTris),
		groups: trisToGroups(inputTris),
		uvs: trisToUVs(inputTris),
		faces: readStoredFaces(target.geometry),
		edges: readStoredEdges(target.geometry) // K9: the undo brings the marks back
	};
	// K14 (BUG-C11): a target with a stored n-gon partition keeps it — every output triangle knows its source face
	const faces = before.faces && info.source ? facesFromSources(tris, info.source, before.faces, readStoredFaces(cutter.geometry)) : null;
	const after = { positions: trisToPositions(tris), groups: slotGroups(tris, targetMats.length + addedMats.length), uvs: trisToUVs(tris), faces, edges: null, ...(resultColors ? { colors: Array.from(resultColors) } : {}) };
	const openIn = openEdgeCount(inputTris) + openEdgeCount(readTriangles(cutter.geometry));
	const openOut = openEdgeCount(tris);
	// 107b-small: inside an open batch (an agent call) the call's batch is the one step; beginHistoryBatch would flush it
	const own = !historyBatchOpen();
	if (own) beginHistoryBatch();
	let ok = false;
	// BUG-C12: the target's stored partition describes the OLD triangles; a result with the same triangle count would
	// have it carried onto unrelated ones, so the swap derives faces afresh (`before.faces` keeps the old for undo)
	const staleTopo = target.geometry.userData?.__topo;
	if (staleTopo) delete target.geometry.userData.__topo;
	// K9 / K-S: the edge marks are keyed by the OLD corners: dropped the same way (the undo side keeps them)
	const staleEdges = target.geometry.userData?.__edges;
	if (staleEdges) delete target.geometry.userData.__edges;
	try {
		ok = commitMeshGeoTriple(targetUuid, before, after);
		if (!ok && staleTopo) target.geometry.userData.__topo = staleTopo;
		if (!ok && staleEdges) target.geometry.userData.__edges = staleEdges;
		// Q9: the cutter's material(s) join the target's slot list AFTER the geometry (whose groups already name the
		// new slots): the list commit keeps the groups it finds, and one undo takes both back
		if (ok && addedMats.length) {
			commitMaterialList(targetUuid, (materials) => ({
				groups: after.groups ?? undefined,
				materials: [
					...materials,
					...addedMats.map((m) => {
						const fresh = cloneSlotMaterial(m);
						if (fresh.userData) delete fresh.userData.slot; // a new slot is a new slot (addMaterialSlot's rule)
						return fresh;
					})
				]
			}));
		}
		if (ok && !options.keepCutter) deleteObjectsByUuid([cutterUuid]);
	} finally {
		if (own) endHistoryBatch(LABEL[op] ?? 'Boolean');
	}
	if (!ok) return { ok: false, error: 'The result is too large to sync' };
	const warnings = info.notes ?? [];
	return {
		ok: true,
		note:
			LABEL[op] +
			' done: ' +
			tris.length +
			' triangles' +
			(openOut ? ` (${openOut} open edges${openIn ? ': the inputs were not closed meshes' : ''})` : '') +
			(warnings.length ? '; ' + warnings.join('; ') : ''),
		triangles: tris.length,
		openEdges: openOut,
		slots: targetMats.length + addedMats.length,
		addedSlots: addedMats.length,
		engine: info.engine === 'module' ? 'module' : 'built-in',
		...(warnings.length ? { warnings } : {})
	};
}

/**
 * Q9: the groups of a result whose triangles are in slot order. A one-material result needs none; a slot list ALWAYS
 * gets them (three draws a material array by walking the groups: none = nothing drawn), slot 0 included.
 * @param {any[]} tris @param {number} slots how many materials the result wears @returns {any[] | null}
 */
function slotGroups(tris, slots) {
	if (slots <= 1) return null;
	return trisToGroups(tris) ?? [{ start: 0, count: tris.length * 3, materialIndex: 0 }];
}

/**
 * K14 (BUG-C11): the result's face partition from each output triangle's SOURCE. Triangles that came from one
 * source face (the target's stored partition; the cutter's stored partition, else one cutter plane) and touch
 * across a welded edge are one face again — an untouched n-gon comes back whole, a cut one as its pieces.
 * @param {any[]} tris the result @param {Int32Array} source per triangle: A triangle t -> t, B triangle t -> -(t + 1)
 * @param {number[][]} facesA the target's stored partition @param {number[][] | null} facesB the cutter's
 * @returns {number[][] | null}
 */
export function facesFromSources(tris, source, facesA, facesB) {
	if (source.length !== tris.length) return null;
	/** @param {number[][] | null} faces */
	const faceOf = (faces) => {
		/** @type {Map<number, number>} */
		const m = new Map();
		(faces ?? []).forEach((f, i) => f.forEach((t) => m.set(t, i)));
		return m;
	};
	const ofA = faceOf(facesA);
	const ofB = faceOf(facesB);
	const key = (/** @type {number} */ i) => {
		const s = source[i];
		if (s >= 0) return 'a' + (ofA.get(s) ?? 't' + s);
		return facesB ? 'b' + (ofB.get(-s - 1) ?? 't' + (-s - 1)) : 'p';
	};
	const keys = tris.map((_, i) => key(i));
	const normals = tris.map((t) => new THREE.Vector3().crossVectors(t[1].clone().sub(t[0]), t[2].clone().sub(t[0])).normalize());
	const inv = weldScaleOf(tris);
	const vk = (/** @type {any} */ v) => `${Math.round(v.x * inv)},${Math.round(v.y * inv)},${Math.round(v.z * inv)}`;
	const parent = tris.map((_, i) => i);
	const find = (/** @type {number} */ a) => {
		while (parent[a] !== a) a = parent[a] = parent[parent[a]];
		return a;
	};
	/** @type {Map<string, number[]>} */
	const edges = new Map();
	tris.forEach((t, i) => {
		for (let e = 0; e < 3; e++) {
			const a = vk(t[e]);
			const b = vk(t[(e + 1) % 3]);
			const k = a < b ? a + '|' + b : b + '|' + a;
			const list = edges.get(k);
			if (list) list.push(i);
			else edges.set(k, [i]);
		}
	});
	for (const list of edges.values())
		for (let x = 0; x < list.length; x++)
			for (let y = x + 1; y < list.length; y++) {
				const i = list[x];
				const j = list[y];
				if (keys[i] !== keys[j]) continue;
				// a cutter with no stored partition: one face per plane
				if (keys[i] === 'p' && normals[i].dot(normals[j]) < 1 - 1e-6) continue;
				const a = find(i);
				const b = find(j);
				if (a !== b) parent[Math.max(a, b)] = Math.min(a, b);
			}
	/** @type {Map<number, number[]>} */
	const groups = new Map();
	tris.forEach((_, i) => {
		const r = find(i);
		const g = groups.get(r);
		if (g) g.push(i);
		else groups.set(r, [i]);
	});
	return [...groups.values()];
}
