// Roadmap 110 (110-data-eyes): the dispatcher's half of the `changed` block (scout 11.2, top-15 row 15). ONE place,
// not tool by tool: before an editing tool runs, `beginChanged` reads a small snapshot of every object its arguments
// name; after it, `endChanged` reads the same objects, the objects the answer names and the objects that are new or
// gone, and src/lib/agent/narrowAnswer.js turns the two into `changed` (objects, what, bounds and size before and
// after, counts). A tool that knows more (edit_mesh counts faces) keeps its own counts and box: `mergeChanged`.
//
// The snapshot is cheap by design: one walk of the scene for the uuid map, then per NAMED object its world pose,
// its world box and a sum over its vertex positions (so a moved vertex shows with the same counts and box). A mesh
// over SUM_MAX_VERTS vertices and every object past FULL_MAX use the cached bounding box and the geometry's version.
// An object under a running animation is read at its AUTHORED pose (list_scene's rule), never the frame it shows.
//
// `history {action: "undo", preview: true}` carries the same block for what it WOULD take back: the last calls' snapshots are kept
// (KEEP_CALLS per caller) and the preview answers the diff from now back to before them, with `preview: true`.

import * as THREE from 'three';
import { get } from 'svelte/store';
import { objectsGroup } from '../../stores/sceneStore.js';
import { isEditOverlay } from '../editOverlays.js';
import { changedFrom, mergeChanged, terseChanged } from '../agent/narrowAnswer.js';

/** tools whose answer carries no `changed`: they read, or what they change is not an object in the scene's tree */
export const NO_CHANGED = new Set([
	'list_scene', 'describe_node_types', 'what_can_you_do', 'list_materials', 'get_material', 'describe_shader_nodes', 'get_post', 'list_hud',
	'get_environment', 'search_assets', 'inspect_runtime', 'validate_scene', 'logs', 'probe', 'list_sequences', 'list_clips', 'uv_islands',
	'check_shapes', 'shader_glsl', 'list_fonts', 'preview_shader', 'playtest', 'control_simulation', 'set_quality', 'upload_asset'
]);

/** a word a snapshot cannot show, for the objects such a call names */
const HINTS = /** @type {Record<string, string>} */ ({
	key_object: 'keyed',
	edit_clip: 'keyed',
	animate_parts: 'keyed',
	create_flow_nodes: 'wired',
	update_flow_nodes: 'wired',
	create_behaviour: 'wired',
	edit_behaviour: 'wired'
});

/** objects read in full on each side of a call; the rest get the cheap read */
const FULL_MAX = 64;
/** objects read at all on each side (a cleared scene of thousands answers counts, not a list) */
const CHEAP_MAX = 400;
/** a mesh up to this many vertices gets the vertex sum */
const SUM_MAX_VERTS = 200000;
/** vertices summed per side of one call; past it an object is read the cheap way (naming a huge group stays quick) */
const SUM_BUDGET = 1500000;
/** strings read out of a call's arguments or answer */
const STRINGS_MAX = 600;
/** calls kept per caller for history {preview} */
const KEEP_CALLS = 32;

/** @param {number} n */
const r3 = (n) => Math.round(n * 1000) / 1000 || 0;

/** every short string in a value, depth first @param {any} v @param {string[]} out @param {number} depth */
function strings(v, out, depth = 0) {
	if (out.length >= STRINGS_MAX || depth > 5) return;
	if (typeof v === 'string') {
		if (v && v.length <= 80) out.push(v);
	} else if (Array.isArray(v)) for (const x of v) strings(x, out, depth + 1);
	else if (v && typeof v === 'object') for (const x of Object.values(v)) strings(x, out, depth + 1);
}

/** the scene as two maps: every object by uuid, and the first object of each name @param {any} group */
function sceneMaps(group) {
	/** @type {Map<string, any>} */
	const byUuid = new Map();
	/** @type {Map<string, any>} */
	const byName = new Map();
	group.traverse((/** @type {any} */ o) => {
		if (o === group || isEditOverlay(o)) return; // Edit Mesh's wireframe is a helper, not something the call made
		byUuid.set(o.uuid, o);
		if (o.name && !byName.has(o.name)) byName.set(o.name, o);
	});
	return { byUuid, byName };
}

const _box = new THREE.Box3();
const _corner = new THREE.Vector3();

/**
 * One mesh's part of a snapshot: its world box joined into `into`, its counts and its shape sum.
 * @param {any} mesh @param {THREE.Matrix4} matrix its world matrix (the authored one under an animation) @param {THREE.Box3} into @param {boolean} cheap
 */
function meshPart(mesh, matrix, into, cheap) {
	const geometry = mesh.geometry;
	const position = geometry?.attributes?.position;
	if (!position?.count) return null;
	const full = !cheap && position.count <= SUM_MAX_VERTS;
	/** @type {string | number} */
	let shape;
	if (full) {
		_box.makeEmpty();
		let sum = 0;
		for (let i = 0; i < position.count; i++) {
			const x = position.getX(i);
			const y = position.getY(i);
			const z = position.getZ(i);
			_box.expandByPoint(_corner.set(x, y, z));
			sum += x * (1 + (i % 13)) + y * (2 + (i % 7)) + z * (3 + (i % 5));
		}
		const index = geometry.index;
		let order = 0;
		if (index) for (let i = 0; i < index.count; i++) order = (order + index.getX(i) * (1 + (i % 11))) % 2147483647;
		shape = sum + order;
	} else {
		if (!geometry.boundingBox) geometry.computeBoundingBox();
		_box.copy(geometry.boundingBox);
		shape = geometry.uuid + ':' + position.version + ':' + (geometry.index?.version ?? 0);
	}
	if (!_box.isEmpty()) into.union(_box.clone().applyMatrix4(matrix));
	return { triangles: Math.floor((geometry.index ? geometry.index.count : position.count) / 3), vertices: position.count, shape };
}

/**
 * @param {any} object
 * @param {{base?: any, cheap?: boolean, parent?: string | null, detached?: boolean, root?: any}} how `base` = its authored pose under an
 *   animation; `detached` = it left the scene (its last world matrix stands); `parent` = its parent's uuid when it is no longer attached
 * @returns {import('../agent/narrowAnswer.js').ObjectSnap & {cheap: boolean}}
 */
export function snapObject(object, how = {}) {
	const cheap = how.cheap === true;
	if (!how.detached) object.updateWorldMatrix(true, true);
	let world = object.matrixWorld;
	/** maps a descendant's live world matrix onto the authored pose @type {THREE.Matrix4 | null} */
	let fix = null;
	const base = how.base;
	if (base && object.parent && Array.isArray(base.pos) && Array.isArray(base.rot) && Array.isArray(base.scale)) {
		const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(base.rot[0], base.rot[1], base.rot[2], object.rotation.order));
		const local = new THREE.Matrix4().compose(new THREE.Vector3().fromArray(base.pos), q, new THREE.Vector3().fromArray(base.scale));
		world = new THREE.Matrix4().multiplyMatrices(object.parent.matrixWorld, local);
		fix = new THREE.Matrix4().multiplyMatrices(world, object.matrixWorld.clone().invert());
	}
	const position = new THREE.Vector3();
	const quaternion = new THREE.Quaternion();
	world.decompose(position, quaternion, new THREE.Vector3());
	const bounds = new THREE.Box3();
	let triangles = 0;
	let vertices = 0;
	/** @type {(string | number)[]} */
	const shapes = [];
	let meshes = 0;
	const add = (/** @type {any} */ mesh) => {
		const part = meshPart(mesh, fix ? new THREE.Matrix4().multiplyMatrices(fix, mesh.matrixWorld) : mesh.matrixWorld, bounds, cheap);
		if (!part) return;
		meshes++;
		triangles += part.triangles;
		vertices += part.vertices;
		shapes.push(part.shape);
	};
	// a mesh is its own geometry (what it parents is another object); a group or an empty is everything under it
	if (object.isMesh) add(object);
	else object.traverse((/** @type {any} */ o) => o.isMesh && add(o));
	const material = Array.isArray(object.material) ? object.material[0] : object.material;
	const color = material?.color?.isColor ? material.color : object.isLight && object.color?.isColor ? object.color : null;
	const parent = how.parent !== undefined ? how.parent : object.parent && object.parent !== how.root ? object.parent.uuid : null;
	return {
		uuid: object.uuid,
		name: object.name || object.type,
		type: object.type,
		parent,
		position: position.toArray().map(r3),
		quaternion: quaternion.toArray(),
		scale: (base && Array.isArray(base.scale) ? base.scale : object.scale.toArray()).map(r3),
		bounds: bounds.isEmpty() ? null : { min: bounds.min.toArray().map(r3), max: bounds.max.toArray().map(r3) },
		...(meshes ? { counts: { triangles, vertices }, shape: shapes.every((s) => typeof s === 'number') ? /** @type {number[]} */ (shapes).reduce((a, b) => a + b, 0) : shapes.join('|') } : {}),
		...(color ? { color: '#' + color.getHexString() } : {}),
		visible: (base && typeof base.visible === 'boolean' ? base.visible : object.visible) !== false,
		cheap
	};
}

/** how many vertices an object's snapshot would sum @param {any} object */
function vertexTotal(object) {
	let n = 0;
	const add = (/** @type {any} */ m) => (n += m.geometry?.attributes?.position?.count ?? 0);
	if (object.isMesh) add(object);
	else object.traverse((/** @type {any} */ o) => o.isMesh && add(o));
	return n;
}

/** @typedef {{tool: string, before: Map<string, any>, after: Map<string, any>, at?: number}} KeptCall */
/** the last editing calls of each caller, newest last @type {Map<string, KeptCall[]>} */
const kept = new Map();

/** @param {{by?: string, owner?: string} | undefined} opts */
const callerOf = (opts) => String(opts?.owner ?? opts?.by ?? '');

/** test seam: forget every kept call */
export function resetChangedProbe() {
	kept.clear();
}

/**
 * Before an editing tool runs: the scene's uuids and a snapshot of every object the arguments name.
 * @param {string} name @param {any} args @param {{by?: string, owner?: string} | undefined} opts
 * @param {(uuid: string) => any} baseOf an object's authored pose while an animation runs, or null
 */
export function beginChanged(name, args, opts, baseOf) {
	if (NO_CHANGED.has(name)) return null;
	const group = get(objectsGroup);
	if (!group) return null;
	// a preview or a list changes nothing: only the preview's own block is added, afterwards
	if (name === 'history' && (args?.preview === true || args?.action === 'list')) return { name, quiet: true, caller: callerOf(opts) };
	// what a frame does anyway: an object deleted before it was ever drawn still has its true world matrix
	group.updateMatrixWorld();
	const { byUuid, byName } = sceneMaps(group);
	/** @type {string[]} */
	const named = [];
	strings(args, named);
	/** @type {Map<string, any>} */
	const targets = new Map();
	for (const s of named) {
		const o = byUuid.get(s) ?? byName.get(s);
		if (o) targets.set(o.uuid, o);
	}
	// undo names nothing: what it can touch is what this caller's last calls touched
	if (name === 'history') for (const call of kept.get(callerOf(opts)) ?? []) for (const uuid of [...call.before.keys(), ...call.after.keys()]) if (byUuid.has(uuid)) targets.set(uuid, byUuid.get(uuid));
	/** @type {Map<string, any>} */
	const before = new Map();
	let n = 0;
	let budget = SUM_BUDGET;
	for (const [uuid, o] of targets) {
		if (n >= CHEAP_MAX) break;
		const verts = vertexTotal(o);
		const cheap = n++ >= FULL_MAX || verts > budget;
		if (!cheap) budget -= verts;
		before.set(uuid, snapObject(o, { base: baseOf(uuid), cheap, root: group }));
	}
	/** parent of every object, for one row per removed tree @type {Map<string, string | null>} */
	const parents = new Map();
	for (const [uuid, o] of byUuid) parents.set(uuid, o.parent && o.parent !== group ? o.parent.uuid : null);
	return { name, quiet: false, caller: callerOf(opts), group, byUuid, parents, before };
}

/** @param {any} result */
const failed = (result) => !!result.error && !result.created && !result.updated;

/**
 * After the tool: the answer with its `changed` block. A failed call gets one only when something did change.
 * @param {NonNullable<ReturnType<typeof beginChanged>>} probe @param {any} args @param {any} result
 * @param {(uuid: string) => any} baseOf
 */
export function endChanged(probe, args, result, baseOf) {
	if (!result || typeof result !== 'object' || Array.isArray(result)) return result;
	if (probe.quiet) return probe.name === 'history' && result.preview === true ? previewChanged(probe.caller, result) : result;
	if (result.needsConfirm || result.alreadyApplied) return result;
	const { group, byUuid: was, parents, before } = /** @type {any} */ (probe);
	const { byUuid: now } = sceneMaps(group);
	/** @type {Map<string, any>} */
	const after = new Map();
	/** @type {Map<string, any>} */
	const then = new Map(before);
	/** @type {Record<string, string[]>} */
	const hints = {};
	/** @type {Record<string, string[]>} */
	const otherwise = {};
	let full = 0;
	let budget = SUM_BUDGET;
	/** @param {string} uuid @param {boolean} [as] the way it was read before (a new object: by count and budget) */
	const read = (uuid, as) => {
		const o = now.get(uuid);
		if (!o || after.has(uuid) || after.size >= CHEAP_MAX) return;
		let cheap = as;
		if (cheap === undefined) {
			const verts = vertexTotal(o);
			cheap = full++ >= FULL_MAX || verts > budget;
			if (!cheap) budget -= verts;
		}
		after.set(uuid, snapObject(o, { base: baseOf(uuid), cheap, root: group }));
	};
	// the objects the arguments named, read the way they were read before
	for (const [uuid, snap] of before) read(uuid, snap.cheap === true);
	// new objects: one row per new tree (a model's parts are inside its row)
	// fw-mcp-enhance M4: create_bones rebuilds the object under its own uuid; the skinned mesh and bones inside it are
	// that object rigged, not a second object "added" with a uuid of its own
	const rebuilt = probe.name === 'create_bones' && typeof result.uuid === 'string' ? result.uuid : '';
	const inside = (/** @type {any} */ o) => {
		for (let p = o.parent; p && p !== group; p = p.parent) if (p.uuid === rebuilt) return true;
		return false;
	};
	for (const [uuid, o] of now) if (!was.has(uuid) && !(o.parent && o.parent !== group && !was.has(o.parent.uuid)) && !(rebuilt && inside(o))) read(uuid);
	// gone objects: one row per removed tree, read off the detached object when the arguments did not name it
	let gone = 0;
	for (const [uuid, o] of was) {
		if (now.has(uuid)) continue;
		const parent = parents.get(uuid) ?? null;
		if (parent && !now.has(parent)) {
			then.delete(uuid); // inside a removed tree: its root's row says it
			continue;
		}
		if (!then.has(uuid) && gone++ < CHEAP_MAX) then.set(uuid, snapObject(o, { cheap: true, detached: true, parent }));
	}
	// the objects the answer names that were here all along are read too (before: only their name is known)
	/** @type {string[]} */
	const named = [];
	strings(result, named);
	for (const s of named) {
		if (!now.has(s) || !was.has(s)) continue;
		if (!then.has(s)) then.set(s, { uuid: s, name: now.get(s).name || now.get(s).type });
		read(s);
	}
	if (!failed(result)) {
		// "updated: [{uuid, ok}]" = the tool says it changed that object, and a snapshot may not show how (a material value, physics)
		for (const row of Array.isArray(result.updated) ? result.updated : []) if (row && typeof row.uuid === 'string' && row.ok !== false && !row.error) otherwise[row.uuid] = ['edited'];
		if (rebuilt && now.has(rebuilt)) hints[rebuilt] = ['rigged'];
		const word = HINTS[probe.name];
		if (word) for (const uuid of [...before.keys(), typeof result.graph === 'string' ? result.graph : '']) if (now.has(uuid)) hints[uuid] = [word];
	}
	const measured = changedFrom(then, after, { hints, otherwise });
	if (failed(result) && !measured.objects.length) return result;
	if (measured.objects.length) keep(probe.caller, probe.name, then, after, measured);
	if (probe.name === 'history' && Array.isArray(result.undone)) forget(probe.caller, result.undone.length);
	const merged = mergeChanged(result.changed, measured);
	if (args && /** @type {any} */ (args).verbose === true) return { ...result, changed: merged };
	// fw-mcp-enhance M1: the short block by default; what the tool's own rows already name is not said twice
	/** @type {string[]} */
	const own = [];
	const { changed: _own, ...rows } = result;
	strings(rows, own);
	return { ...result, changed: terseChanged(merged, own) };
}

/** remember a call's two sides (only the objects that changed) for history {preview}
 * @param {string} caller @param {string} tool @param {Map<string, any>} before @param {Map<string, any>} after @param {any} block */
function keep(caller, tool, before, after, block) {
	if (tool === 'history') return;
	const uuids = new Set(block.objects.map((/** @type {any} */ o) => o.uuid));
	const pick = (/** @type {Map<string, any>} */ m) => new Map([...m].filter(([uuid]) => uuids.has(uuid)));
	const list = kept.get(caller) ?? [];
	list.push({ tool, before: pick(before), after: pick(after), at: Date.now() });
	if (list.length > KEEP_CALLS) list.shift();
	kept.set(caller, list);
}

/** objects a compare shot draws (the rest are counted) */
const COMPARE_MAX = 12;

/**
 * 110 (110-data-eyes-2): screenshot {compare: "undo"} — the newest editing call any AI made in this tab that history
 * would take back: its tool and, per object it changed, the world box before and after (null = not there).
 * @returns {{tool: string, at: number, objects: {uuid: string, name: string, before: any, after: any}[], more: number} | null}
 */
export function lastChange() {
	/** @type {KeptCall | null} */
	let best = null;
	for (const list of kept.values()) {
		const call = list[list.length - 1];
		if (call && (!best || (call.at ?? 0) >= (best.at ?? 0))) best = call;
	}
	if (!best) return null;
	const call = best;
	const uuids = [...new Set([...call.before.keys(), ...call.after.keys()])];
	return {
		tool: call.tool,
		at: call.at ?? 0,
		objects: uuids.slice(0, COMPARE_MAX).map((uuid) => {
			const b = call.before.get(uuid);
			const a = call.after.get(uuid);
			return { uuid, name: String((a ?? b)?.name ?? uuid), before: b?.bounds ?? null, after: a?.bounds ?? null };
		}),
		more: Math.max(0, uuids.length - COMPARE_MAX)
	};
}

/** an undo took the newest `count` calls back @param {string} caller @param {number} count */
function forget(caller, count) {
	const list = kept.get(caller);
	if (list) list.splice(Math.max(0, list.length - count));
}

/**
 * history {preview}: what taking the listed calls back would change, from now to before them. Left out when the
 * kept calls do not line up with the list (a call that changed no object has no kept sides).
 * @param {string} caller @param {any} result
 */
function previewChanged(caller, result) {
	const rows = Array.isArray(result.wouldUndo) ? result.wouldUndo : [];
	const list = kept.get(caller) ?? [];
	if (!rows.length || !list.length) return result;
	/** @type {KeptCall[]} newest first */
	const calls = [];
	let at = list.length - 1;
	for (const row of rows) {
		while (at >= 0 && list[at].tool !== row?.tool) at--;
		if (at < 0) break;
		calls.push(list[at--]);
	}
	if (!calls.length) return result;
	/** @type {Map<string, any>} */
	const nowSide = new Map();
	/** @type {Map<string, any>} */
	const thenSide = new Map();
	/** @type {Set<string>} */
	const seen = new Set();
	for (const call of calls) {
		for (const uuid of new Set([...call.before.keys(), ...call.after.keys()])) {
			// newest call first: its `after` is the object now; the oldest call's `before` is where the undo lands
			if (!seen.has(uuid)) {
				seen.add(uuid);
				if (call.after.has(uuid)) nowSide.set(uuid, call.after.get(uuid));
			}
			if (call.before.has(uuid)) thenSide.set(uuid, call.before.get(uuid));
			else thenSide.delete(uuid);
		}
	}
	const block = changedFrom(nowSide, thenSide);
	return { ...result, changed: { preview: true, ...block, say: 'if undone: ' + block.say, ...(calls.length < rows.length ? { note: 'covers the newest ' + calls.length + ' of ' + rows.length + ' calls' } : {}) } };
}
