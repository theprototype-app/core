// Roadmap 85 G1-G7 — SHAPE AND MODEL OBJECTS: the agent / assistant geometry tools.
//
//   set_geometry   change a primitive's params (or its TYPE in place, box → cylinder) through the
//                  Inspector's own `applyGeometry` — the `geometry` message + history kind; a spline
//                  tube takes path / radii through `commitSplineEdit` (the `splineedit` path)
//   create_lathe   a lathe from a profile (params.points on the Lathe spec)
//   create_tube    a tube along a 3D path with per-point radii (57.1's spline record)
//   extrude_shape  an outline + holes → a slab (the Extrude spec)
//   edit_mesh      faceEdit / meshEdit operators on a face or vertex selection, without a session
//   create_mesh    a mesh from vertices / faces / uvs
// Every write is a path a person's edit already takes, so peers, Undo (one step per call — the
// caller's history batch), the viewer gate and the A8 log behave as for the Inspector.
//
// G7: an object whose vertices were hand-edited (`userData.vertexEdited` / `faceEdited`) would lose
// those edits on a rebuild, so G1-G4 refuse it unless the call says `force: true`.
//
// faceEdit / splineTool are loaded on first use: both sit deep in the history import family, and
// this module is part of the assistant's static graph (and of the catalog generator's SSR load).
import { LOFT_GTYPE, loadVectorCore, isVectorObject } from '$lib/vector/vectorGate.js'; // 108 M3; 110-defects (2)
import { checksFor } from './loftTools.js'; // 108 M3: the result in words
import { parentTarget } from './parentTarget.js';
import { get } from 'svelte/store';
import { aiAutoUnwrap, readAutoUnwrapOff } from './providers.js'; // fw-mesh-features stage 4: auto unwrap of created meshes
import * as THREE from 'three';
import { objectsGroup, pokeScene, isLocked, isVRMode, globalRenderer, TControls, marqueeRect } from '../../stores/sceneStore.js';
import { peers, specatorMode } from '../../stores/appStore.js';
import { meshReplacedNote } from '$lib/meshGeoApply';
import { applyGeometry, geometryParamsOf } from '$lib/geometryEdit';
import { GEOMETRY_PARAMS, geometrySpec } from '$lib/geometryParams';
import { PROFILE_MAX_POINTS, OUTLINE_MAX_POINTS, OUTLINE_MAX_HOLES } from '$lib/customGeometries';
import { recordObjectPresence, recordTransform, historyMark, rollbackTo, beginHistoryBatch, endHistoryBatch, historyBatchOpen } from '$lib/history';
// 110-live-edits: edit_mesh {play} = the call's ops played over time in this tab (one undo step, one wire envelope)
import { PLAY_WORDS, parsePlay, startEditPlay, controlEditPlay, geometryFrame, keepFrame, playTooBig } from './editPlayer.js';
import { beginWireBatch, endWireBatch } from '$lib/wireBatch.js';
import { moveObjectToGroup } from '$lib/objectActions';
import { setSubdivision, subdivOf, isSubdivisible, SUBDIV_MAX_LEVELS, modifiersOf, setModifiers, applyModifiers, loadSubdivView, MODIFIERS_MAX } from '$lib/subdivProp'; // mesh-ai-subdiv, modifier-stack
import { toHexColor } from '$lib/materialParamRules.js';
import { setPhysicsFor, physicsShapeChanged } from '$lib/physics';
import { readStoredFaces } from '$lib/meshTopology';
import { paletteColorFor } from '$lib/palette';
import { lockSkip } from './lockNote.js';
import { aiCreatePhysics } from './aiPhysicsDefault.js';
import { shapePose, checkShapes, SHAPES_MAX, SHAPE_ACTIONS } from './shapeBatchCore.js';
import { applyShadowFlags } from './shadowFlags.js';
import { meshOffsetLocal, orientationOf } from './orientTransform.js';
import { frameFromNormal } from '../gizmo/gizmoFrames.js';
import { catmullClark, subdivisionSize, smoothSubdivideTriangles } from './worldToolsCore.js';
import { MAX_SNAPSHOT } from '../meshBudget';
import {
	bindSlot,
	bindPart,
	DIRECTION_WORDS,
	vertexKey,
	applySelect,
	previewOf,
	meshFromData,
	vertexColorsLinear,
	MESH_MAX_VERTICES,
	MESH_MAX_FACES,
	MESH_MAX_MATERIALS,
	slotOfTri
} from './meshSelectCore.js';
// 110-mesh-words: edges mode, selection by words, the transform op, the pick as data
import { SELECT_MODES, SELECT_WORDS_HELP, edgeKey, meshTopo, parseSelectWords, pickByWords, describePick, parseTransform, transformPoints, softWeights, namedSetsOn, NAMED_MAX_TRIANGLES, easeSelect, easeOps, opNameHint, objectNameRefusal } from './meshWordsCore.js';
import { islandsOf } from './uvToolsCore.js';
import { changedBlock } from '$lib/agent/narrowAnswer.js';
import { uiStateViews } from './uiStateCore.js';
import { meshFacts } from './meshFactsCore.js'; // 110: edit_mesh {summary: true}
import { slotIndexOf } from '$lib/materialSlotsCore.js';
import { readParts, lostPartsOf, withPart, withoutPart, renamedPart, beginPartFold, endPartFold } from '$lib/meshParts.js';
import { partsSummary, suggestParts } from './meshPartsCore.js';

/** the tool names this module answers */
export const GEOMETRY_TOOL_NAMES = ['set_geometry', 'create_lathe', 'create_tube', 'extrude_shape', 'edit_mesh', 'create_mesh', 'create_shapes', 'update_mesh', 'duplicate', 'align_objects', 'boolean_objects', 'convert_to_mesh'];

/** how many objects one set_geometry call reshapes, and ops one edit_mesh call runs */
const MAX_UPDATES = 100;
const MAX_OPS = 20;
const TUBE_MAX_POINTS = 200;
const TUBE_MAX_RADIUS = 50;

/** types set_geometry may change a primitive INTO (Terrain is made, not converted) */
/** diorama2: the smallest size (metres) any primitive takes from an agent — create_objects params and set_geometry alike */
export const MIN_SIZE = 0.001;

// (64-vector: a Vector shape is drawn or made by create_shape's vector kinds, never converted into)
const TYPE_TARGETS = Object.keys(GEOMETRY_PARAMS).filter((t) => t !== 'Terrain' && t !== 'Vector' && t !== 'Loft'); // 108 M3: a loft is made, not converted

/** @param {number} n */
const r3 = (n) => Math.round(n * 1000) / 1000;

/** @param {string} uuid */
function objectOf(uuid) {
	return get(objectsGroup)?.getObjectByProperty('uuid', uuid);
}

/** @param {any} data */
function broadcast(data) {
	/** @type {any} */
	const peer = get(peers);
	if (peer) peer.send(data);
}

/**
 * mcp-shapes: put a freshly made object (still at the scene root, already announced) into `parentUuid` and give it
 * its LOCAL pose there — create_objects' order: nest first, then place. attach() keeps the world pose, so placing
 * first read every coordinate as world space and the part landed at the inverse of the group's transform.
 * @param {any} object @param {any} args @param {{position?: number[], rotation?: number[], scale?: number[]}} pose
 * @returns {string | null} a warning when parentUuid names no group
 */
function nestLocal(object, args, pose) {
	const target = parentTarget(args.parentUuid);
	if (!target) return null;
	// diorama2: callers check parentTarget BEFORE making anything; a parent gone since then is still said
	if ('error' in target) return target.error;
	moveObjectToGroup(object.uuid, target.parent.uuid, { anyParent: true });
	const before = { pos: object.position.toArray(), rot: [object.rotation.x, object.rotation.y, object.rotation.z], scale: object.scale.toArray() };
	if (pose.position) object.position.fromArray(pose.position);
	if (pose.rotation) object.rotation.set(pose.rotation[0], pose.rotation[1], pose.rotation[2]);
	if (pose.scale) object.scale.fromArray(pose.scale);
	const after = { pos: object.position.toArray(), rot: [object.rotation.x, object.rotation.y, object.rotation.z], scale: object.scale.toArray() };
	pokeScene();
	broadcast({ type: 'move', uuid: object.uuid, pos: after.pos, rot: after.rot, scale: after.scale });
	recordTransform({ uuid: object.uuid, before, after });
	return null;
}

/** G7: has a person (or edit_mesh) changed this object's vertices by hand? @param {any} object */
const handEdited = (object) => !!(object?.userData?.vertexEdited || object?.userData?.faceEdited);

const HAND_EDITED =
	'its vertices were edited by hand (Edit Mesh / sculpt / edit_mesh) and rebuilding from params would throw those edits away — pass force: true to rebuild anyway';

/** a colour an AI may pass: hex or a plain CSS name, else null @param {any} v */
const colorOf = (v) => toHexColor(v) ?? (typeof v === 'string' && /^[a-z]{3,20}$/i.test(v.trim()) ? v.trim().toLowerCase() : null);

/**
 * Check a param patch against a registry spec. Sizes are clamped to MIN_SIZE (diorama2; the Inspector's minimum before) and to
 * 1 km (create_objects' cap — the Inspector's slider maximum is a UI range, not a limit), counts to
 * the spec's range (they are what costs triangles), words to the spec's options.
 * @param {string} gtype @param {any} raw an object {key: value}, or create_objects' positional array
 * @returns {{patch: Record<string, any>, errors: string[], warnings: string[]}}
 */
export function cleanParamPatch(gtype, raw) {
	const spec = geometrySpec(gtype);
	/** @type {Record<string, any>} */
	const patch = {};
	/** @type {string[]} */
	const errors = [];
	/** @type {string[]} */
	const warnings = [];
	if (!spec) return { patch, errors: ['no editable params for ' + gtype], warnings };
	const rows = spec.params;
	let entries = /** @type {[string, any][]} */ ([]);
	if (Array.isArray(raw)) {
		const keys = spec.order.filter((k) => rows.some((p) => p.key === k));
		entries = raw.slice(0, keys.length).map((v, i) => [keys[i], v]);
	} else if (raw && typeof raw === 'object') entries = Object.entries(raw);
	else if (raw !== undefined) errors.push('params: an object like {"width": 3} (keys from list_scene\'s geometry)');
	for (const [key, value] of entries) {
		const row = rows.find((p) => p.key === key);
		if (!row) {
			errors.push('params.' + key + ': not a ' + gtype + ' param — one of ' + rows.map((p) => p.key).join(', '));
			continue;
		}
		if (row.kind === 'bool') {
			if (typeof value !== 'boolean') errors.push('params.' + key + ': true or false');
			else patch[key] = value;
		} else if (row.kind === 'choice') {
			if (!row.options?.includes(value)) errors.push('params.' + key + ': one of ' + (row.options ?? []).join(', '));
			else patch[key] = value;
		} else {
			if (typeof value !== 'number' || !Number.isFinite(value)) {
				errors.push('params.' + key + ': a number');
				continue;
			}
			// diorama2: ONE small minimum for every primitive's sizes (an Octahedron radius clamped to 0.1 while a
			// Sphere took 0.006): a size the Inspector starts above 0 may go down to MIN_SIZE here
			const lo = gtype !== 'Terrain' && row.kind === 'slider' && (row.min ?? 0) > 0 ? MIN_SIZE : (row.min ?? -1000);
			const hi = row.kind === 'slider' ? Math.max(row.max ?? 1000, 1000) : (row.max ?? 1000);
			let v = row.kind === 'int' ? Math.round(value) : value;
			v = Math.min(Math.max(v, lo), hi);
			if (v !== value) warnings.push('params.' + key + ' ' + value + ' → ' + r3(v) + ' (range ' + r3(lo) + '..' + r3(hi) + ')');
			patch[key] = v;
		}
	}
	return { patch, errors, warnings };
}

/** 110-defects (b): split a Vector's colour keys out of a set_geometry params object @param {any} raw */
function vectorColours(raw) {
	if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
	/** @type {Record<string, any>} */
	const rest = {};
	/** @type {Record<string, string>} */
	const patch = {};
	/** @type {string[]} */
	const errors = [];
	for (const [key, value] of Object.entries(raw)) {
		if (key !== 'fill' && key !== 'fill2' && key !== 'stroke') rest[key] = value;
		else if (typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value.trim())) patch[key] = value.trim().toLowerCase();
		else errors.push('params.' + key + ': a hex colour #rrggbb');
	}
	return { rest, patch, errors };
}

/** the editable shape list_scene shows, for a result @param {any} object */
function shapeOf(object) {
	const gp = object?.userData?.geometryParams;
	if (!gp?.gtype) return undefined;
	/** @type {any} */
	const out = { type: gp.gtype };
	for (const [k, v] of Object.entries(gp.params ?? {})) if (typeof v === 'number') out[k] = r3(v);
	else if (typeof v === 'boolean') out[k] = v;
	return out;
}

// ---- G1 set_geometry -----------------------------------------------------------------------------

/** @param {any} u @returns {Promise<any>} */
async function setGeometryOne(u) {
	const uuid = String(u?.uuid ?? '');
	const object = objectOf(uuid);
	if (!object) return { uuid, error: 'no object with that uuid' };
	const lock = lockSkip(uuid, object);
	if (lock) return { uuid, skipped: lock };
	// 64-text TX7: a text's shape IS its record (words, font, depth, bevel …) — textTools edits it
	if (object.userData?.textPath) return await (await import('./textTools.js')).setTextOne(uuid, u.params);
	if (!object.geometry || !object.isMesh) return { uuid, error: 'not a mesh — set_geometry reshapes primitives, lathes, tubes and extrusions' };
	// a spline tube: its record is the shape (57.1), edited through the spline path
	if (object.userData?.spline?.points?.length) return await setSplineShape(uuid, object, u);
	const current = geometryParamsOf(object);
	if (!current) return { uuid, error: 'this mesh has no editable params (an import or a hand-built mesh) — use edit_mesh' };
	if (handEdited(object) && u.force !== true) return { uuid, error: 'not changed: ' + HAND_EDITED, handEdited: true };
	// 108 M3: a sweep / loft's rows come from the vector core chunk; the edit is refused when an older peer in the
	// session would get a mesh too big to send, and the answer carries the result in words
	if (current.gtype === LOFT_GTYPE) return await setLoftOne(uuid, object, current, u);
	let gtype = current.gtype;
	if (u.type !== undefined) {
		const want = TYPE_TARGETS.find((t) => t.toLowerCase() === String(u.type).toLowerCase());
		if (!want) return { uuid, error: 'type: one of ' + TYPE_TARGETS.join(', ') };
		if (current.gtype === 'Terrain') return { uuid, error: 'type: a terrain stays a terrain (its sculpting lives in the mesh)' };
		gtype = want;
	}
	// 110-defects (b): a Vector shape's colours (fill, fill2, stroke) are params too, as create_vector's hint says
	const colours = gtype === 'Vector' ? vectorColours(u.params) : null;
	const { patch, errors, warnings } = cleanParamPatch(gtype, colours ? colours.rest : u.params);
	if (colours) {
		errors.push(...colours.errors);
		Object.assign(patch, colours.patch);
	}
	if (errors.length) return { uuid, ok: false, errors };
	if (gtype === current.gtype && !Object.keys(patch).length) return { uuid, ok: false, errors: ['nothing to change: give params or type'] };
	const wasEdited = handEdited(object);
	if (!applyGeometry(uuid, patch, { gtype })) return { uuid, ok: false, errors: ['the ' + gtype + ' could not be built from those params'] };
	if (wasEdited) warnings.push('force: the hand edits were replaced by the rebuilt ' + gtype);
	const after = objectOf(uuid);
	return { uuid, ok: true, geometry: shapeOf(after), ...(gtype !== current.gtype ? { from: current.gtype } : {}), ...(warnings.length ? { warnings } : {}) };
}

/** 108 M3: set_geometry on a sweep / loft @param {string} uuid @param {any} object @param {any} current @param {any} u */
async function setLoftOne(uuid, object, current, u) {
	if (u.type !== undefined) return { uuid, error: 'type: a sweep or loft keeps its kind (make a new one with create_shape {action: "loft"})' };
	const core = await loadVectorCore();
	const { patch, errors, warnings } = cleanParamPatch(LOFT_GTYPE, u.params);
	if (errors.length) return { uuid, ok: false, errors };
	if (!Object.keys(patch).length) return { uuid, ok: false, errors: ['nothing to change: give params (twist, scaleStart, scaleEnd, segments, samples, smooth, caps, closed)'] };
	const refusal = (await import('$lib/vector/vectorActions.js')).oldPeerRefusal(core.cleanLoft({ ...current.params, ...patch }));
	if (refusal) return { uuid, ok: false, errors: [refusal] };
	if (!applyGeometry(uuid, patch)) return { uuid, ok: false, errors: ['the loft could not be built from those params'] };
	const after = objectOf(uuid);
	const p = after?.userData?.geometryParams?.params ?? {};
	return { uuid, ok: true, triangles: core.loftBudget(p).triangles, params: { twist: p.twist, scaleStart: p.scaleStart, scaleEnd: p.scaleEnd, segments: p.segments, samples: p.samples, smooth: p.smooth, caps: p.caps, closed: p.closed }, checks: checksFor(after), ...(warnings.length ? { warnings } : {}) };
}

/** @param {any} args */
async function setGeometryTool(args) {
	const updates = Array.isArray(args?.updates) ? args.updates.slice(0, MAX_UPDATES) : [];
	if (!updates.length) return { error: 'no updates — pass updates: [{ uuid, params: { width: 3 } }] or [{ uuid, type: "Cylinder" }]' };
	/** @type {any[]} */
	const results = [];
	for (const u of updates) results.push(await setGeometryOne(u));
	const failed = results.filter((r) => r.error || r.errors || r.skipped).length;
	if (failed === results.length) return { error: 'nothing was reshaped: ' + (results[0].error ?? results[0].errors?.[0] ?? results[0].skipped), updated: results };
	return failed ? { updated: results, warning: failed + ' of ' + results.length + ' did not apply — see errors' } : { updated: results };
}

// ---- G3 tubes: the spline record ------------------------------------------------------------------

/**
 * A path + radii → a spline record (scene-local points, re-seated around their centroid) or an error.
 * @param {any} args @returns {{record: any, center: number[]} | {error: string}}
 */
export function tubeRecordOf(args) {
	// fw-mcp-enhance M5: a ring from a few numbers instead of a point list
	let ring = null;
	if (args?.ring !== undefined) {
		if (args.path !== undefined) return { error: 'ring: not with path (a ring makes its own closed path)' };
		ring = ringPathOf(args.ring);
		if ('error' in ring) return { error: ring.error };
	}
	const path = ring ? ring.path : args?.path;
	if (!Array.isArray(path) || path.length < 2) return { error: 'path: at least 2 points [x, y, z] (or ring: {shape, size, at} for a closed ring)' };
	if (path.length > TUBE_MAX_POINTS) return { error: 'path: at most ' + TUBE_MAX_POINTS + ' points (the curve is smooth between them)' };
	for (let i = 0; i < path.length; i++) {
		const p = path[i];
		if (!Array.isArray(p) || p.length !== 3 || !p.every((n) => typeof n === 'number' && Number.isFinite(n) && Math.abs(n) <= 1000))
			return { error: 'path[' + i + ']: [x, y, z] numbers within ±1000' };
	}
	const radius = args.radius === undefined ? 0.05 : Number(args.radius);
	if (!Number.isFinite(radius) || radius <= 0) return { error: 'radius: a positive number (metres)' };
	/** @type {number[]} */
	let radii = path.map(() => radius);
	if (args.radii !== undefined) {
		if (!Array.isArray(args.radii) || args.radii.length !== path.length || !args.radii.every((/** @type {any} */ r) => typeof r === 'number' && r > 0))
			return { error: 'radii: one positive radius per path point (' + path.length + ')' };
		radii = args.radii;
	}
	const center = ring ? ring.center : [0, 1, 2].map((k) => path.reduce((s, p) => s + p[k], 0) / path.length);
	const radial = args.radialSegments === undefined ? 8 : Math.round(Number(args.radialSegments));
	const closed = ring ? true : args.closed === true;
	// M5: samples from the path's LENGTH, not 12 a span whatever its size (a 24-point ring made ~9k triangles): one
	// sample about every 1.5 radii, never finer than 1/96 of the path; tubularSegments = the whole path's count
	const spans = closed ? path.length : path.length - 1;
	let length = 0;
	for (let i = 0; i < spans; i++) length += Math.hypot(...[0, 1, 2].map((k) => path[(i + 1) % path.length][k] - path[i][k]));
	let per = 12;
	if (args.tubularSegments !== undefined) {
		const total = Number(args.tubularSegments);
		if (!Number.isFinite(total) || total < 3 || total > 900) return { error: 'tubularSegments: 3 to 900 samples along the whole path' };
		per = Math.min(Math.max(Math.ceil(total / spans), 2), 64);
	} else if (length > 0) per = Math.min(Math.max(Math.round(length / spans / Math.max(Math.min(...radii) * 1.5, length / 96)), 2), 12);
	return {
		center,
		record: {
			points: path.map((p, i) => ({ pos: [p[0] - center[0], p[1] - center[1], p[2] - center[2]], radius: Math.min(Math.max(radii[i], 0.002), TUBE_MAX_RADIUS) })),
			color: colorOf(args.color) ?? '#b0b4ba',
			closed,
			radialSegments: Number.isFinite(radial) ? radial : 8,
			segmentsPerSpan: per
		}
	};
}

/**
 * M5: a closed ring path from {shape, size, at, axis, flatten, corner, power}. size = [width, height] across the
 * ring's centre line; axis = the ring's normal (z: on a wall facing front; y: flat on the ground; x: on a side wall);
 * flatten 0..0.9 cuts that share off the top as a flat chord. The tube keeps its thickness all the way round.
 * @param {any} r @returns {{path: number[][], center: number[]} | {error: string}}
 */
export function ringPathOf(r) {
	if (!r || typeof r !== 'object' || Array.isArray(r)) return { error: 'ring: {shape: "ellipse" | "superellipse" | "roundedRect", size: [width, height], at: [x, y, z], axis: "x" | "y" | "z", flatten: 0-0.9}' };
	const shape = r.shape ?? 'ellipse';
	if (!['ellipse', 'superellipse', 'roundedRect'].includes(shape)) return { error: 'ring.shape: ellipse, superellipse or roundedRect' };
	const size = typeof r.size === 'number' ? [r.size, r.size] : r.size;
	if (!Array.isArray(size) || size.length !== 2 || !size.every((n) => typeof n === 'number' && n > 0 && n <= 1000)) return { error: 'ring.size: [width, height] in metres (or one number for both)' };
	const at = r.at ?? [0, 0, 0];
	if (!Array.isArray(at) || at.length !== 3 || !at.every((n) => typeof n === 'number' && Number.isFinite(n) && Math.abs(n) <= 1000)) return { error: 'ring.at: the centre [x, y, z]' };
	const axis = r.axis ?? 'z';
	if (!['x', 'y', 'z'].includes(axis)) return { error: 'ring.axis: x, y or z (the ring\'s normal; z = on a wall facing the front, y = flat on the ground)' };
	const flatten = r.flatten === undefined ? 0 : Number(r.flatten);
	if (!Number.isFinite(flatten) || flatten < 0 || flatten > 0.9) return { error: 'ring.flatten: 0 to 0.9 (the share of the height cut off the top as a flat edge)' };
	const [a, b] = [size[0] / 2, size[1] / 2];
	/** @type {number[][]} */
	let uv = [];
	if (shape === 'roundedRect') {
		const c = Math.min(r.corner === undefined ? Math.min(a, b) / 2 : Number(r.corner), a, b);
		if (!Number.isFinite(c) || c < 0) return { error: 'ring.corner: the corner radius in metres' };
		// each corner as three points on its arc, the straight sides between them
		for (const [sx, sy, from] of [[1, 1, 0], [-1, 1, 90], [-1, -1, 180], [1, -1, 270]])
			for (const d of [0, 45, 90]) {
				const t = ((from + d) * Math.PI) / 180;
				uv.push([sx * (a - c) + c * Math.cos(t), sy * (b - c) + c * Math.sin(t)]);
			}
	} else {
		const n = shape === 'ellipse' ? 12 : 16;
		const power = shape === 'superellipse' ? Number(r.power ?? 4) : 2;
		if (!Number.isFinite(power) || power < 0.5 || power > 20) return { error: 'ring.power: 0.5 to 20 (2 = an ellipse, 4 = a squircle)' };
		for (let i = 0; i < n; i++) {
			const t = (i / n) * Math.PI * 2;
			const [c, s2] = [Math.cos(t), Math.sin(t)];
			uv.push([a * Math.sign(c) * Math.abs(c) ** (2 / power), b * Math.sign(s2) * Math.abs(s2) ** (2 / power)]);
		}
	}
	if (flatten > 0) {
		const top = b - flatten * 2 * b;
		uv = uv.map(([u, v]) => [u, Math.min(v, top)]);
		// points pressed onto the flat edge that share a place are one point
		uv = uv.filter((p, i) => i === 0 || Math.hypot(p[0] - uv[i - 1][0], p[1] - uv[i - 1][1]) > 1e-6);
	}
	const r6 = (/** @type {number} */ n) => Math.round(n * 1e6) / 1e6;
	const path = uv.map(([u, v]) => (axis === 'z' ? [at[0] + u, at[1] + v, at[2]] : axis === 'y' ? [at[0] + u, at[1], at[2] - v] : [at[0], at[1] + v, at[2] - u]).map(r6));
	return { path, center: [...at] };
}

/** set_geometry on a spline tube @param {string} uuid @param {any} object @param {any} u */
async function setSplineShape(uuid, object, u) {
	const st = await import('$lib/splineTool');
	const before = object.userData.spline;
	/** @type {any} */
	const next = { ...before, points: before.points.map((/** @type {any} */ p) => ({ pos: [...p.pos], radius: p.radius })) };
	/** @type {string[]} */
	const errors = [];
	if (u.path !== undefined) {
		// a new path is in SCENE space like create_tube's: re-seat it on the object's own origin
		const made = tubeRecordOf({ path: u.path, radius: before.points[0]?.radius ?? 0.05 });
		if ('error' in made) errors.push(made.error);
		else {
			const o = object.position;
			next.points = u.path.map((/** @type {number[]} */ p, /** @type {number} */ i) => ({ pos: [p[0] - o.x, p[1] - o.y, p[2] - o.z], radius: next.points[i]?.radius ?? next.points[next.points.length - 1]?.radius ?? 0.05 }));
		}
	}
	if (u.radii !== undefined) {
		if (!Array.isArray(u.radii) || u.radii.length !== next.points.length || !u.radii.every((/** @type {any} */ r) => typeof r === 'number' && r > 0))
			errors.push('radii: one positive radius per path point (' + next.points.length + ')');
		else next.points = next.points.map((/** @type {any} */ p, /** @type {number} */ i) => ({ ...p, radius: u.radii[i] }));
	} else if (u.radius !== undefined) {
		if (!(typeof u.radius === 'number' && u.radius > 0)) errors.push('radius: a positive number');
		else next.points = next.points.map((/** @type {any} */ p) => ({ ...p, radius: u.radius }));
	}
	if (u.closed !== undefined) next.closed = u.closed === true;
	if (u.radialSegments !== undefined) next.radialSegments = Number(u.radialSegments);
	if (u.params !== undefined || u.type !== undefined) errors.push('a tube takes path, radius / radii, closed, radialSegments (not params / type)');
	if (errors.length) return { uuid, ok: false, errors };
	if (!st.commitSplineEdit(uuid, before, next)) return { uuid, ok: false, errors: ['the tube could not be rebuilt'] };
	return { uuid, ok: true, tube: { points: next.points.length, closed: !!object.userData.spline?.closed } };
}

/** @param {any} args */
async function createTubeTool(args) {
	const made = tubeRecordOf(args);
	if ('error' in made) return { error: made.error };
	const target = parentTarget(args.parentUuid);
	if (target && 'error' in target) return { error: target.error };
	const group = get(objectsGroup);
	if (!group) return { error: 'no scene' };
	const st = await import('$lib/splineTool');
	// created as a 2-point stub and then given its record: the `object` message carries the mesh's whole
	// vertex list as plain numbers, which binarypack cannot send for a long tube; the record is tiny
	const stub = { ...made.record, points: [made.record.points[0], made.record.points[made.record.points.length - 1]] };
	const mesh = st.createSplineMesh(stub, new THREE.Vector3(...made.center));
	if (!mesh) return { error: 'the tube could not be built' };
	mesh.name = String(args.name || 'Tube').slice(0, 120);
	group.add(mesh);
	// fw-mcp-enhance: toJSON sends the MATRIX, and no frame has drawn yet: without this a peer got the tube at the
	// origin (e2e agent-mcp-enhance 6 measured [0, 0, 0] on the host for a ring made at [0, 1.6, 3])
	mesh.updateMatrix();
	pokeScene();
	recordObjectPresence('create', mesh);
	broadcast({ type: 'object', element: mesh.toJSON() });
	// mcp-shapes: in a group the path is in the GROUP's space — the tube sits at the path's centre there
	const warning = nestLocal(mesh, args, { position: made.center, rotation: [0, 0, 0], scale: [1, 1, 1] });
	st.commitSplineEdit(mesh.uuid, stub, made.record);
	const physics = aiCreatePhysics(args, undefined);
	if (physics) setPhysicsFor(mesh.uuid, physics);
	const warnings = [...(warning ? [warning] : []), ...applyShadowFlags(mesh, args)];
	return { created: [{ uuid: mesh.uuid, name: mesh.name, points: made.record.points.length, position: made.center.map(r3), ...(warnings.length ? { warnings } : {}) }] };
}

// ---- G2 / G4 parametric shapes: create a base primitive, then give it its params ----------------------

/** @typedef {(spec: any, extraTypes?: string[]) => any} CreateBase create_objects' own createOne */

/**
 * A 2D point list from the agent, checked (not silently cleaned — a wrong profile should say so).
 * @param {any} list @param {string} field @param {number} min @param {number} max
 * @returns {number[][] | string} points, or the error
 */
function points2(list, field, min, max) {
	if (!Array.isArray(list) || list.length < min) return field + ': at least ' + min + ' points [x, y]';
	if (list.length > max) return field + ': at most ' + max + ' points';
	for (let i = 0; i < list.length; i++) {
		const p = list[i];
		if (!Array.isArray(p) || p.length !== 2 || !p.every((n) => typeof n === 'number' && Number.isFinite(n) && Math.abs(n) <= 1000))
			return field + '[' + i + ']: [x, y] numbers within ±1000';
	}
	return list;
}

/** @param {CreateBase} createBase @param {string} gtype @param {any} args @param {Record<string, any>} params */
function createParametric(createBase, gtype, args, params) {
	const base = createBase({ ...args, kind: 'primitive', primitive: gtype, params: undefined }, [gtype]);
	if (base.error) return { error: base.error };
	if (!applyGeometry(base.uuid, params, { gtype })) return { error: 'the ' + gtype + ' could not be built from those params', created: [base] };
	return { created: [{ ...base, geometry: shapeOf(objectOf(base.uuid)) }] };
}

/** a lathe's params from the agent's args, or the error @param {any} args @returns {{params: Record<string, any>} | {error: string}} */
function latheParamsOf(args) {
	const profile = points2(args?.profile, 'profile', 2, PROFILE_MAX_POINTS);
	if (typeof profile === 'string') return { error: profile };
	if (profile.some((p) => p[0] < 0)) return { error: 'profile: x is the radius from the Y axis, so it cannot be negative' };
	/** @type {Record<string, any>} */
	const params = { points: profile };
	if (args.segments !== undefined) params.segments = Number(args.segments);
	if (args.phiStart !== undefined) params.phiStart = Number(args.phiStart);
	if (args.phiLength !== undefined) params.phiLength = Number(args.phiLength);
	return { params };
}

/** @param {CreateBase} createBase @param {any} args */
function createLatheTool(createBase, args) {
	const made = latheParamsOf(args);
	if ('error' in made) return { error: made.error };
	return createParametric(createBase, 'Lathe', args, made.params);
}

/**
 * 110 row 4: create_lathe {on: {reference, axis, size, snap}}: the profile is a SIDE VIEW's pixels along one side of its
 * outline; the solid stands on the picture, at its scale (referenceTools.latheOnReference)
 * @param {CreateBase} createBase @param {any} args
 */
async function createLatheOnReference(createBase, args) {
	const ref = await import('./referenceTools.js');
	const placed = await ref.latheOnReference(args.on, args.profile);
	if ('error' in placed) return { error: placed.error };
	const e = new THREE.Euler().setFromQuaternion(placed.quaternion, 'XYZ');
	const { on: _on, ...rest } = args;
	const call = { segments: 48, ...rest, profile: placed.profile, position: placed.position.toArray(), rotation: [e.x, e.y, e.z] };
	const made = latheParamsOf(call);
	if ('error' in made) return { error: made.error };
	const out = createParametric(createBase, 'Lathe', call, made.params);
	if (out.error || !out.created?.[0]?.uuid) return out;
	return { ...out, on: placed.facts, changed: ref.changedByCreating([out.created[0].uuid], { points: placed.profile.length }), check: 'screenshot {reference: {id: "' + placed.facts.reference + '", overlay: "' + out.created[0].uuid + '"}} draws it over the picture' };
}

/** an extrusion's params from the agent's args, or the error @param {any} args @returns {{params: Record<string, any>} | {error: string}} */
function extrudeParamsOf(args) {
	const outline = points2(args?.points, 'points', 3, OUTLINE_MAX_POINTS);
	if (typeof outline === 'string') return { error: outline };
	/** @type {number[][][]} */
	const holes = [];
	if (args.holes !== undefined) {
		if (!Array.isArray(args.holes) || args.holes.length > OUTLINE_MAX_HOLES) return { error: 'holes: a list of up to ' + OUTLINE_MAX_HOLES + ' outlines' };
		for (let i = 0; i < args.holes.length; i++) {
			const h = points2(args.holes[i], 'holes[' + i + ']', 3, OUTLINE_MAX_POINTS);
			if (typeof h === 'string') return { error: h };
			holes.push(h);
		}
	}
	const depth = args.depth === undefined ? 0.2 : Number(args.depth);
	if (!Number.isFinite(depth) || depth <= 0 || depth > 100) return { error: 'depth: a positive number of metres (≤ 100)' };
	/** @type {Record<string, any>} */
	const params = { points: outline, holes, depth };
	const bevel = args.bevel;
	if (bevel !== undefined && bevel !== false) {
		params.bevel = true;
		if (bevel && typeof bevel === 'object') {
			if (bevel.thickness !== undefined) params.bevelThickness = Number(bevel.thickness);
			if (bevel.size !== undefined) params.bevelSize = Number(bevel.size);
			if (bevel.segments !== undefined) params.bevelSegments = Number(bevel.segments);
		}
	}
	if (args.curveSegments !== undefined) params.curveSegments = Number(args.curveSegments);
	return { params };
}

/** @param {CreateBase} createBase @param {any} args */
async function extrudeShapeTool(createBase, args) {
	// 110 row 2: on {reference, size} = points and holes are a reference picture's PIXELS; the slab lies on the picture,
	// in its frame and scale, its back face on the plane (facts only: no pixel is read, nobody is asked)
	if (args.on !== undefined) {
		const depth = args.depth === undefined ? 0.2 : Number(args.depth);
		if (!Number.isFinite(depth) || depth <= 0 || depth > 100) return { error: 'depth: a positive number of metres (≤ 100)' };
		const ref = await import('./referenceTools.js');
		// 110 row 5: on.snap moves the points placed by eye onto the picture's nearest strong edge first (app-side)
		const hasHoles = Array.isArray(args.holes);
		const snap = await ref.snapOnReference(args.on, Array.isArray(args.points) ? [args.points, ...(hasHoles ? args.holes : [])] : [], { closed: true });
		if ('error' in snap) return { error: snap.error };
		const points = snap.snapped ? snap.rings[0] : args.points;
		const holes = snap.snapped && hasHoles ? snap.rings.slice(1) : args.holes;
		const placed = ref.onReference(args.on, points, holes, { min: 3, lift: depth / 2 + 0.003, what: 'points', snapped: snap.snapped });
		if ('error' in placed) return { error: placed.error };
		const e = new THREE.Euler().setFromQuaternion(placed.quaternion, 'XYZ');
		const { on: _on, ...rest } = args;
		const call = { ...rest, points: placed.rings[0], holes: placed.rings.slice(1), depth, position: placed.position.toArray(), rotation: [e.x, e.y, e.z] };
		const made = extrudeParamsOf(call);
		if ('error' in made) return { error: made.error };
		const out = createParametric(createBase, 'Extrude', call, made.params);
		if (out.error || !out.created?.[0]?.uuid) return out;
		return { ...out, on: placed.facts, changed: ref.changedByCreating([out.created[0].uuid], { points: placed.rings[0].length, holes: placed.holes }), check: 'screenshot {reference: {id: "' + placed.facts.reference + '", overlay: "' + out.created[0].uuid + '"}} draws it over the picture' };
	}
	const made = extrudeParamsOf(args);
	if ('error' in made) return { error: made.error };
	return createParametric(createBase, 'Extrude', args, made.params);
}

// ---- G6 create_mesh --------------------------------------------------------------------------------

/**
 * mcp-shapes: create_mesh `materials` = the slots faceMaterials index into: [{color, roughness, metalness, opacity,
 * emissive}]. Checked here (an error names the slot) and built as MeshStandardMaterial.
 * @param {any} list @returns {{specs: any[]} | {error: string}}
 */
export function meshMaterialSpecs(list) {
	if (list === undefined) return { specs: [] };
	if (!Array.isArray(list) || !list.length || list.length > MESH_MAX_MATERIALS) return { error: 'materials: a list of 1-' + MESH_MAX_MATERIALS + ' {color, roughness, metalness, …}' };
	/** @type {any[]} */
	const specs = [];
	for (let i = 0; i < list.length; i++) {
		const m = list[i];
		const at = 'materials[' + i + ']';
		if (!m || typeof m !== 'object' || Array.isArray(m)) return { error: at + ': an object like {"color": "#aa6633", "roughness": 0.8}' };
		/** @type {any} */
		const spec = {};
		for (const [key, value] of Object.entries(m)) {
			if (key === 'color' || key === 'emissive') {
				const hex = colorOf(value);
				if (!hex) return { error: at + '.' + key + ': a hex colour like "#ff8800"' };
				spec[key] = hex;
			} else if (key === 'roughness' || key === 'metalness' || key === 'opacity' || key === 'emissiveIntensity') {
				const hi = key === 'emissiveIntensity' ? 100 : 1;
				if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > hi) return { error: at + '.' + key + ': a number from 0 to ' + hi };
				spec[key] = value;
			} else if (key === 'name') spec.name = String(value).slice(0, 60);
			else return { error: at + '.' + key + ': not a material field — color, roughness, metalness, opacity, emissive, emissiveIntensity, name' };
		}
		specs.push(spec);
	}
	return { specs };
}

/** @param {any} spec one meshMaterialSpecs entry @param {string} fallback colour @param {any} args */
function meshMaterial(spec, fallback, args) {
	const m = new THREE.MeshStandardMaterial({ roughness: spec.roughness ?? 0.85, metalness: spec.metalness ?? 0 });
	m.color.set(spec.color ?? fallback);
	if (spec.emissive) m.emissive.set(spec.emissive);
	if (spec.emissiveIntensity !== undefined) m.emissiveIntensity = spec.emissiveIntensity;
	if (spec.opacity !== undefined && spec.opacity < 1) {
		m.opacity = spec.opacity;
		m.transparent = true;
	}
	if (spec.name) m.name = spec.name;
	// mcp-shapes: per-vertex colours multiply the slot's colour; flatShading = one normal per triangle in the shader
	if (Array.isArray(args.colors)) m.vertexColors = true;
	if (args.flatShading === true) m.flatShading = true;
	return m;
}

/**
 * 85b G9: `subdivide: 1-2` smooths the polygon mesh the call gives (Catmull-Clark: corners round off, a cube of six
 * quads comes out a rounded box), checked against the caps BEFORE it runs. The input is checked first as given, so
 * an error names the index the caller sent. @param {any} args @param {number} slots
 * @returns {{args: any, levels: number} | {error: string}}
 */
export function subdividedArgs(args, slots = 0) {
	if (args?.subdivide === undefined || args.subdivide === 0) return { args, levels: 0 };
	const levels = args.subdivide;
	if (levels !== 1 && levels !== 2) return { error: 'subdivide: 1 or 2 (each level smooths and makes about four times the faces)' };
	const plain = meshFromData(args, slots);
	if ('error' in plain) return plain;
	const size = subdivisionSize(args, levels);
	if (size.vertices > MESH_MAX_VERTICES || size.faces > MESH_MAX_FACES)
		return { error: 'subdivide: ' + levels + ' level' + (levels > 1 ? 's' : '') + ' would make about ' + size.faces + ' faces and ' + size.vertices + ' vertices; the caps are ' + MESH_MAX_FACES + ' faces and ' + MESH_MAX_VERTICES + ' vertices — send fewer faces or subdivide: 1' };
	const out = catmullClark(args, levels);
	return { args: { ...args, ...out, subdivide: undefined, smooth: args.smooth ?? true }, levels };
}

/**
 * diorama2: a create_mesh / update_mesh call with its `colors` made linear (vertexColorsLinear: sRGB by default, hex
 * allowed, colorSpace "linear" to pass numbers through) and colorSpace consumed. @param {any} args
 * @returns {{args: any} | {error: string}}
 */
function withLinearColors(args) {
	const made = vertexColorsLinear(args?.colors, args?.colorSpace);
	if ('error' in made) return made;
	if (args?.colors === undefined && args?.colorSpace === undefined) return { args };
	const { colorSpace: _c, ...rest } = args;
	return { args: made.colors ? { ...rest, colors: made.colors } : rest };
}

/** 85b G6b: what each data mesh was made from, kept in THIS tab for update_mesh {patch} (a patch edits the authored
 * vertex list, which the triangle soup on the wire no longer holds) @type {Map<string, any>} */
const meshSources = new Map();

/**
 * The automatic unwrap of a mesh create_mesh is about to commit: a temporary geometry (positions + the face
 * partition) through the session worker's seam unwrap with its own seams. Null when the device turned it off
 * or it wrote nothing. @param {any} data @returns {Promise<{ uvs: number[], answer: any } | null>}
 */
async function autoUnwrapData(data) {
	if (!get(aiAutoUnwrap) || readAutoUnwrapOff()) return null;
	const g = new THREE.BufferGeometry();
	g.setAttribute('position', new THREE.Float32BufferAttribute(data.positions, 3));
	if (data.partition?.length) g.userData.__topo = { counts: data.partition.map((/** @type {number[]} */ f) => f.length), tris: data.partition.flat() };
	const { runSeamUnwrap } = await import('$lib/meshSession.js');
	const r = await runSeamUnwrap(g, { auto: true });
	g.dispose();
	if (!r?.uv || !r.solved) return null;
	const uvs = Array.from(r.uv, (x) => (Number.isFinite(x) ? x : 0));
	return { uvs, answer: { islands: r.solved, ...(r.problems?.length ? { problems: r.problems.slice(0, 5) } : {}) } };
}

/** @param {any} args */
async function createMeshTool(args) {
	const lin = withLinearColors(args);
	if ('error' in lin) return { error: lin.error };
	args = lin.args;
	const mats = meshMaterialSpecs(args.materials);
	if ('error' in mats) return { error: mats.error };
	const source = args;
	const sub = subdividedArgs(args, mats.specs.length);
	if ('error' in sub) return { error: sub.error };
	args = sub.args;
	const data = meshFromData(args, mats.specs.length);
	if ('error' in data) return { error: data.error };
	if (args.color !== undefined && !colorOf(args.color)) return { error: 'color: a hex colour like "#ff8800"' };
	const group = get(objectsGroup);
	if (!group) return { error: 'no scene' };
	const fe = await import('$lib/faceEdit');
	// a one-triangle stub on the `object` message (whose plain-number vertex list binarypack cannot
	// carry for a big mesh), then the real triangles on the meshgeo channel (raw bytes, the face
	// partition beside them) — one presence + one meshgeo entry, one undo step in the call's batch
	const stub = new THREE.BufferGeometry();
	stub.setAttribute('position', new THREE.Float32BufferAttribute(data.positions.slice(0, 9), 3));
	if (data.colors) stub.setAttribute('color', new THREE.Float32BufferAttribute(data.colors.slice(0, 9), 3));
	stub.computeVertexNormals();
	const mesh = new THREE.Mesh(stub);
	// diorama2: vertex colours MULTIPLY the material colour, so with colors and no color the material is white (a
	// palette pastel used to tint every vertex colour); a slot with its own color keeps it
	const base = colorOf(args.color) ?? (data.colors ? '#ffffff' : paletteColorFor(mesh.uuid));
	// one slot = a plain material; several = an array, drawn through the geometry groups the meshgeo carries
	const slots = mats.specs.length ? mats.specs.map((spec) => meshMaterial(spec, base, args)) : [meshMaterial({}, base, args)];
	mesh.material = slots.length > 1 ? slots : slots[0];
	mesh.name = String(args.name || 'Mesh').slice(0, 120);
	if (args.smooth === true) mesh.userData.shading = 'smooth';
	const target = parentTarget(args.parentUuid);
	if (target && 'error' in target) return { error: target.error };
	const nested = !!target;
	const pose = shapePose(args, nested);
	if ('error' in pose) return { error: pose.error };
	// at the root the pose rides the `object` message; in a group it is set AFTER nesting (nestLocal)
	if (!nested) {
		if (pose.position) mesh.position.fromArray(pose.position);
		if (pose.rotation) mesh.rotation.set(pose.rotation[0], pose.rotation[1], pose.rotation[2]);
		if (pose.scale) mesh.scale.fromArray(pose.scale);
	}
	group.add(mesh);
	pokeScene();
	recordObjectPresence('create', mesh);
	broadcast({ type: 'object', element: mesh.toJSON() });
	/** @type {string[]} */
	const warnings = [];
	const warning = nestLocal(mesh, args, nested ? pose : {});
	if (warning) warnings.push(warning);
	const before = { positions: data.positions.slice(0, 9), groups: null, uvs: null, faces: null };
	// a single slot draws every triangle: its groups would only mark them all slot 0
	/** @type {any} */
	const after = { positions: data.positions, groups: slots.length > 1 ? data.groups : null, uvs: data.uvs, faces: data.partition, ...(data.colors ? { colors: data.colors } : {}) };
	// owner addition (5 Dec, fw-mesh-features stage 4): no uvs given = an automatic seam unwrap in the worker
	// (sharp edges, then cut what is still closed), in the SAME commit (one undo step); unwrap: false or the
	// device's Settings > AI "Unwrap new meshes" off skips it. Only at creation: nothing re-unwraps a mesh.
	const unwrapped = args.uvs === undefined && source.unwrap !== false ? await autoUnwrapData(data) : null;
	if (unwrapped?.uvs) after.uvs = unwrapped.uvs;
	if (!fe.commitMeshGeoTriple(mesh.uuid, before, after)) return { error: 'the mesh is too large to sync', created: [{ uuid: mesh.uuid, name: mesh.name }] };
	const physics = aiCreatePhysics(args, undefined);
	if (physics) setPhysicsFor(mesh.uuid, physics);
	warnings.push(...applyShadowFlags(mesh, args));
	meshSources.set(mesh.uuid, { source: pickMeshSource(source), levels: sub.levels, slots: mats.specs.length });
	return {
		created: [
			{
				uuid: mesh.uuid,
				name: mesh.name,
				triangles: data.triangles,
				...(sub.levels ? { subdivided: sub.levels } : {}),
				faces: data.partition.length,
				...(slots.length > 1 ? { materials: slots.length } : {}),
				...(data.colors ? { vertexColors: true } : {}),
				...(unwrapped ? { unwrapped: unwrapped.answer } : {}),
				...(warnings.length ? { warnings } : {})
			}
		]
	};
}

// ---- G5 edit_mesh ----------------------------------------------------------------------------------

// 99 K8: subdivide_smooth = Catmull-Clark (the kernel's, as create_shape's subdivide)
// 107b-small (S1): the toolbox's Loop cut, Bridge, Solidify (on the picked faces) and its Symmetry / Cleanup rows (WHOLE
// mesh: no select needed), through faceEdit.meshOpOnObject
const REGION_MESH_OPS = ['loop_cut', 'bridge', 'solidify'];
const WHOLE_OPS = ['symmetrize', 'merge', 'recalc_normals', 'triangulate', 'quads', 'shading', 'repair', 'derive_marks', 'subdivision', 'modifier']; // 110-defects (10): shading; mesh-ai-subdiv: subdivision; modifier-stack: modifier
/** 110-defects (10): primitives drawn with smooth normals that an edit leaves faceted */
const ROUND_TYPES = ['Sphere', 'Cylinder', 'Cone', 'Torus', 'TorusKnot', 'Capsule', 'Lathe', 'Tube'];
// 110-mesh-words: `transform` (scale / rotate / offset / along the normals) moves the picked elements' vertices, in
// every mode; EDGES are the third mode, with the toolbox's edge ops (faceEdit.edgeOpOnObject)
const FACE_OPS = ['extrude', 'inset', 'move', 'bevel', 'subdivide', 'subdivide_smooth', 'bisect', 'delete', 'flip', 'duplicate', 'separate', 'knife', 'transform', 'shear', ...REGION_MESH_OPS, ...WHOLE_OPS]; // mesh-tools-tail: duplicate, separate, knife
const VERTEX_OPS = ['weld', 'smooth', 'dissolve', 'bevel', 'delete', 'connect', 'create_face', 'move', 'transform', 'shear'];
const EDGE_OPS = ['bevel', 'dissolve', 'slide', 'extrude', 'subdivide', 'fill', 'delete', 'transform', 'crease', 'mark'];
/**
 * mesh-ai-subdiv: the shape of a `subdivision` op, checked before any op runs. It is the Inspector's Subdivision
 * property (levels 0 = off, 1-3; uv "linear" | "smooth"), or with apply: true its Apply button.
 * @param {any} op @returns {string | null}
 */
function subdivisionOpError(op) {
	if (op.apply !== undefined && typeof op.apply !== 'boolean') return 'subdivision: apply is true or false';
	if (op.uv !== undefined && op.uv !== 'linear' && op.uv !== 'smooth') return 'subdivision: uv is "linear" or "smooth"';
	if (op.levels !== undefined && !(Number.isInteger(op.levels) && op.levels >= 0 && op.levels <= SUBDIV_MAX_LEVELS)) return 'subdivision: levels 0 (off) to ' + SUBDIV_MAX_LEVELS;
	if (op.levels === undefined && op.uv === undefined && !op.apply) return 'subdivision: give levels 0 (off) to ' + SUBDIV_MAX_LEVELS + ', uv, or apply: true';
	if (op.apply && op.levels === 0) return 'subdivision: apply needs levels 1 to ' + SUBDIV_MAX_LEVELS + ' (or none: the level the object has)';
	return null;
}

/**
 * mesh-ai-subdiv: run a `subdivision` op. The property goes through subdivProp.setSubdivision (its own undo entry
 * and its one peer message; the mesh stays the cage). apply: true is the Inspector's Apply: Catmull-Clark on the
 * whole cage at the stored level, then the property off.
 * @param {any} fe the faceEdit module @param {string} uuid @param {any} object @param {any} op
 * @returns {{ levels: number, uv?: string, applied?: number } | string} what the object has now, or the error
 */
function subdivisionOp(fe, uuid, object, op) {
	if (!isSubdivisible(object)) return 'subdivision: this object is not a plain mesh';
	const stored = subdivOf(object);
	if (op.levels !== undefined || op.uv !== undefined) {
		const levels = op.levels ?? stored?.levels ?? 0;
		if (!levels && op.levels === undefined) return 'subdivision: uv needs levels 1 to ' + SUBDIV_MAX_LEVELS + ' (this object has no subdivision)';
		setSubdivision(uuid, levels ? { levels, uv: op.uv ?? stored?.uv ?? 'linear' } : null);
	}
	const now = subdivOf(object);
	if (!op.apply) return now ? { levels: now.levels, uv: now.uv } : { levels: 0 };
	if (!now) return 'subdivision: nothing to apply (this object has no subdivision; give levels 1 to ' + SUBDIV_MAX_LEVELS + ')';
	if (modifiersOf(object)) return 'subdivision: apply the modifiers first ({op: "modifier", apply: true}): they sit under the subdivision';
	const all = Array.from({ length: fe.facePartitionOf(object.geometry).tris.length }, (_, i) => i);
	const r = foldedOp(uuid, object, () => fe.faceOpOnObject(uuid, 'subdivide_smooth', all, { levels: now.levels }));
	if (!r.ok) return 'subdivision: ' + r.error;
	setSubdivision(uuid, null);
	return { levels: 0, applied: now.levels };
}

// ---- modifier-stack (1.96): the Inspector's Modifiers stack as one op, in subdivision's shape ---------------------
const MODIFIER_KINDS = ['mirror', 'bevel', 'solidify'];
const MODIFIER_FROM = { angle: 'angle', sharp: 'marks', all: 'none' };

/**
 * The shape of a `modifier` op, checked before any op runs: {type, ...} adds an entry (at: n = replaces entry n's
 * values), {at, remove} takes one off ({remove} alone = all), {apply} makes the stack (or entry `at`) the mesh.
 * @param {any} op @returns {string | null}
 */
function modifierOpError(op) {
	const fin = (/** @type {any} */ v) => typeof v === 'number' && Number.isFinite(v);
	for (const k of ['apply', 'remove', 'clip', 'even']) if (op[k] !== undefined && typeof op[k] !== 'boolean') return 'modifier: ' + k + ' is true or false';
	if (op.at !== undefined && !(Number.isInteger(op.at) && op.at >= 1 && op.at <= MODIFIERS_MAX)) return 'modifier: at is the position in the stack, 1 to ' + MODIFIERS_MAX;
	if (op.type !== undefined && !MODIFIER_KINDS.includes(op.type)) return 'modifier: type is "mirror", "bevel" or "solidify"';
	if (op.type === undefined && !op.apply && !op.remove) return 'modifier: give type "mirror" | "bevel" | "solidify", or remove: true, or apply: true';
	if (op.type !== undefined && op.remove) return 'modifier: remove takes at (the position) or nothing (the whole stack), not a type';
	if (op.type === 'mirror') {
		if (op.axis !== undefined && !['x', 'y', 'z'].includes(op.axis)) return 'modifier mirror: axis "x", "y" or "z" (the object\'s own; a second mirror for a second axis)';
		if (op.merge !== undefined && !(fin(op.merge) && op.merge >= 0 && op.merge <= 1)) return 'modifier mirror: merge 0 to 1 m (the seam weld distance)';
	}
	if (op.type === 'bevel') {
		if (op.width !== undefined && !(fin(op.width) && op.width > 0 && op.width <= 10)) return 'modifier bevel: width above 0, up to 10 m';
		if (op.segments !== undefined && !(Number.isInteger(op.segments) && op.segments >= 1 && op.segments <= 6)) return 'modifier bevel: segments 1 to 6';
		if (op.from !== undefined && !(op.from in MODIFIER_FROM)) return 'modifier bevel: from "angle" (edges sharper than angle, default 30), "sharp" (marked sharp or creased) or "all"';
		if (op.angle !== undefined && !(fin(op.angle) && op.angle >= 1 && op.angle <= 180)) return 'modifier bevel: angle 1 to 180 degrees';
	}
	if (op.type === 'solidify') {
		if (op.distance !== undefined && !(fin(op.distance) && op.distance !== 0 && Math.abs(op.distance) <= 10)) return 'modifier solidify: distance (the thickness) from -10 to 10 m, not 0';
		if (op.amount !== undefined && !(fin(op.amount) && op.amount >= -1 && op.amount <= 1)) return 'modifier solidify: amount -1 (grow inward, the default) to 1 (outward); 0 = centred';
	}
	return null;
}

/**
 * Run a `modifier` op through subdivProp (one undo entry and one peer message per change; the mesh itself changes
 * only with apply). Answers the stack the object has now and the triangles it draws.
 * @param {string} uuid @param {any} object @param {any} op
 * @returns {Promise<{ stack: any[], triangles?: number, notes?: string[], applied?: number } | string>}
 */
async function modifierOp(uuid, object, op) {
	if (!isSubdivisible(object)) return 'modifier: this object is not a plain mesh';
	const view = await loadSubdivView();
	let stack = view.normalizeStack(modifiersOf(object) ?? []);
	if (op.at !== undefined && op.at > stack.length) return 'modifier: at ' + op.at + ' is past the end (the stack has ' + stack.length + (stack.length === 1 ? ' entry' : ' entries') + ')';
	if (op.type !== undefined) {
		const known = op.at !== undefined && stack[op.at - 1].type === op.type ? stack[op.at - 1] : {};
		/** @type {any} */
		const entry = { ...known, type: op.type };
		if (op.type === 'mirror') Object.assign(entry, op.axis !== undefined && { axis: op.axis }, op.merge !== undefined && { merge: op.merge }, op.clip !== undefined && { clip: op.clip });
		if (op.type === 'bevel')
			Object.assign(entry, op.width !== undefined && { width: op.width }, op.segments !== undefined && { segments: op.segments }, op.angle !== undefined && { angle: op.angle }, op.from !== undefined && { limit: MODIFIER_FROM[/** @type {'angle'} */ (op.from)] });
		if (op.type === 'solidify') Object.assign(entry, op.distance !== undefined && { thickness: op.distance }, op.amount !== undefined && { offset: op.amount }, op.even !== undefined && { even: op.even });
		if (op.at !== undefined) stack = stack.map((/** @type {any} */ m, /** @type {number} */ i) => (i === op.at - 1 ? entry : m));
		else if (stack.length >= MODIFIERS_MAX) return 'modifier: the stack is full (' + MODIFIERS_MAX + ' entries): apply or remove one first';
		else stack = [...stack, entry];
		stack = view.normalizeStack(stack);
		setModifiers(uuid, stack);
	} else if (op.remove) {
		if (!stack.length) return 'modifier: nothing to remove (this object has no modifier)';
		stack = op.at !== undefined ? stack.filter((/** @type {any} */ _m, /** @type {number} */ i) => i !== op.at - 1) : [];
		setModifiers(uuid, stack);
	}
	if (op.apply) {
		if (!stack.length) return 'modifier: nothing to apply (this object has no modifier)';
		// with a type the whole stack is applied (the new entry included); with at alone, that entry
		const index = op.type === undefined && op.at !== undefined ? op.at - 1 : null;
		const applied = index === null ? stack.length : 1;
		const r = await applyModifiers(uuid, index);
		if (!r.ok) return 'modifier: ' + r.error;
		return { stack: view.normalizeStack(modifiersOf(object) ?? []), triangles: r.triangles, applied };
	}
	if (!stack.length) return { stack: [] };
	const m = view.measureStack(object, stack);
	return { stack, triangles: m.triangles, ...(m.notes.length ? { notes: m.notes } : {}) };
}

/** @type {Record<string, string[]>} */
const OPS_OF = { faces: FACE_OPS, vertices: VERTEX_OPS, edges: EDGE_OPS };

/** @typedef {'faces' | 'vertices' | 'edges'} MeshMode */
/** what an op left selected, for the next op that names no select: triangles, or welded edge / vertex keys
 * @typedef {{mode: MeshMode, tris?: number[], keys?: string[]} | null} Carry */

/** bisect's clear words: above / below the plane (the normal's side) or the kernel's own outer / inner @type {Record<string, string>} */
const BISECT_CLEAR = { outer: 'outer', inner: 'inner', above: 'outer', below: 'inner' };
/** a loop cut that runs ALONG its ring (110-mesh-words), or a bisect with no select (fw-mesh-tools T6: the whole mesh,
 * as a whole-object cut is meant): it needs no pick of its own @param {any} op */
const cutsAlong = (op) => (op?.op === 'loop_cut' && (op.around !== undefined || op.through !== undefined)) || (op?.op === 'bisect' && op.select === undefined) || op?.op === 'knife';

/**
 * What the words need beyond the mesh: world metres, UV islands, the loops the call's last loop cut made.
 * @param {any} object @param {any[]} tris @param {import('./meshWordsCore.js').Topo} topo @param {any} parsed @param {number} slots @param {string[][]} loops
 */
function wordContext(object, tris, topo, parsed, slots, loops) {
	// fw-mesh-tools T3: a list's context = what each of its selects needs
	if (parsed.any) return Object.assign({}, ...parsed.any.map((/** @type {any} */ p) => wordContext(object, tris, topo, p, slots, loops)));
	const w = parsed.words;
	/** @type {{toWorld?: (p: number[]) => number[], islandOfFace?: (f: number) => number, islands?: number, newLoops?: number[][], tris?: any[], named?: {loops: Set<number>[], rings: Set<number>[]} | null, markedEdges?: Set<number>}} */
	const ctx = {};
	if (w.outer) ctx.tris = tris;
	// fw-mesh-tools T11: "loop 2" / "ring 1" = summary's own numbering, worked out on the mesh as it is now
	if (w.named) {
		/** @type {import('./meshFactsCore.js').NamedSets} */
		const keep = {};
		if (tris.length <= NAMED_MAX_TRIANGLES) meshFacts(tris, topo.faces.map((f) => f.tris), { keep });
		ctx.named = namedSetsOn(topo, keep);
	}
	object.updateWorldMatrix(true, false);
	const m = object.matrixWorld;
	const v = new THREE.Vector3();
	ctx.toWorld = (p) => v.set(p[0], p[1], p[2]).applyMatrix4(m).toArray();
	if (w.island) {
		// numbered as uv_islands numbers them: the textured triangles one slot draws, in order
		const slot = parsed.base?.slotIndex ?? 0;
		const rows = tris.map((t, tri) => ({ tri, uv: t.uv })).filter((r) => r.uv && slotOfTri(tris[r.tri], slots) === slot);
		if (rows.length) {
			const groups = islandsOf(rows);
			/** @type {Map<number, number>} */
			const ofTri = new Map();
			groups.forEach((g, n) => g.forEach((ri) => ofTri.set(rows[ri].tri, n)));
			ctx.islands = groups.length;
			ctx.islandOfFace = (f) => ofTri.get(topo.faces[f].tris[0]) ?? -1;
		}
	}
	if (w.marked) {
		// the stored marks (corner-keyed: corner c's edge runs to the next corner of its triangle) as edge numbers
		const st = object.geometry.userData?.__edges;
		const bit = w.marked === 'crease' ? 255 : w.marked === 'sharp' ? 512 : 256;
		/** @type {Set<number>} */
		const set = new Set();
		const n = Math.min(st?.at?.length ?? 0, st?.val?.length ?? 0);
		for (let i = 0; i < n; i++) {
			if (!(Number(st.val[i]) & bit)) continue;
			const c = Number(st.at[i]);
			const t = Math.floor(c / 3);
			const a = tris[t]?.[c % 3];
			const b = tris[t]?.[(c + 1) % 3];
			const e = a && b ? topo.edgeAt.get(edgeKey(vertexKey(a), vertexKey(b))) : undefined;
			if (e !== undefined) set.add(e);
		}
		ctx.markedEdges = set;
	}
	if (w.newLoop !== null) ctx.newLoops = loops.map((keys) => /** @type {number[]} */ (keys.map((k) => topo.edgeAt.get(k)).filter((i) => i !== undefined)));
	return ctx;
}

/** the mean normal around the picked corners (angle-weighted), object-local, or null when they cancel
 * @param {any[]} tris @param {Set<string>} set */
function pickNormalOf(tris, set) {
	const sum = new THREE.Vector3();
	const tn = new THREE.Vector3();
	for (const t of tris) {
		tn.crossVectors(t[1].clone().sub(t[0]), t[2].clone().sub(t[0]));
		if (tn.lengthSq() < 1e-20) continue;
		tn.normalize();
		for (let c = 0; c < 3; c++)
			if (set.has(vertexKey(t[c]))) sum.addScaledVector(tn, t[(c + 1) % 3].clone().sub(t[c]).angleTo(t[(c + 2) % 3].clone().sub(t[c])));
	}
	return sum.length() > 1e-6 ? sum.normalize() : null;
}

/**
 * Lane mac-edit-mesh-shear: edit_mesh `shear` {axis, along, amount, pivot, orientation} on the picked vertices (faces
 * = their corners), as Edit Mesh's Shear does (meshShear.js states the rule). The frame: "local" (default, the
 * object's own axes and units), "world", "normal" (the pick's own frame: Edit Mesh's Local) or a face; the pivot:
 * "center" (default, the middle of the pick) or [x,y,z] in the object's own space. One meshgeo commit.
 * @returns {string | null} the error, or null
 */
function shearOp(/** @type {any} */ fe, /** @type {string} */ uuid, /** @type {any} */ object, /** @type {any} */ op, /** @type {Set<string>} */ set, /** @type {any[]} */ tris) {
	const axis = typeof op.axis === 'string' ? op.axis.toLowerCase() : op.axis;
	const along = typeof op.along === 'string' ? op.along.toLowerCase() : op.along;
	const problem = fe.shearProblem(axis, along, op.amount);
	if (problem) return 'shear: ' + problem;
	/** @type {any} */
	let pivot = null;
	if (op.pivot === undefined || op.pivot === 'center' || op.pivot === 'centre') {
		pivot = fe.shearCentre(tris.flatMap((/** @type {any[]} */ t) => t.filter((v) => set.has(vertexKey(v)))));
	} else if (Array.isArray(op.pivot) && op.pivot.length === 3 && op.pivot.every((/** @type {any} */ n) => typeof n === 'number' && Number.isFinite(n))) {
		pivot = new THREE.Vector3(op.pivot[0], op.pivot[1], op.pivot[2]);
	} else return 'shear: pivot "center" (the middle of the pick, the default) or [x, y, z] in the object\'s own space';
	if (!pivot) return 'shear: the selection picks no vertices';
	const o = op.orientation;
	let matrix;
	if (o === undefined || o === null || o === 'local') matrix = fe.shearMatrix({ axis, along, amount: op.amount, pivot });
	else if (o === 'normal') {
		const n = pickNormalOf(tris, set);
		if (!n) return 'shear: orientation "normal" needs a pick whose normals do not cancel (pick fewer vertices, or use "local")';
		const axes = [new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, 1)];
		matrix = fe.shearMatrix({ axis, along, amount: op.amount, pivot, quat: frameFromNormal(n, axes) });
	} else {
		const frame = orientationOf(o, object, objectOf);
		if ('error' in frame) return 'shear: ' + frame.error.replace(/^orientation: /, 'orientation ') + ' (or "local" / "normal")';
		object.updateWorldMatrix(true, false);
		matrix = fe.shearLocalMatrix({ axis, along, amount: op.amount, quat: frame.quat, pivot: object.localToWorld(pivot.clone()) }, object.matrixWorld);
	}
	return fe.shearVertices(uuid, [...set], matrix) ? null : 'shear: nothing moved (every picked vertex sits on the pivot along "along")';
}

/**
 * The selection as the op needs it, read off the object's CURRENT geometry (indices are always
 * against the mesh as it is when that op runs).
 * @param {any} fe faceEdit @param {any} object @param {MeshMode} mode @param {any} parsed parseSelectWords' result
 * @param {number} [slots] (107b-faces) the object's material slot count: each face's slot, for a slot filter
 * @param {string[][]} [loops] the loops the call's last loop cut made (select.newLoop)
 * @returns {{tris: any[], topo: import('./meshWordsCore.js').Topo, picked: any[], outOfRange: number[], note?: string} | {error: string}}
 */
function resolveSelection(fe, object, mode, parsed, slots, loops = []) {
	// fw-mesh-tools T3: a list of selects = the union of what each picks, numbered on the mesh as it is now
	if (parsed?.any) {
		/** @type {Set<number>} */
		const all = new Set();
		/** @type {Set<number>} */
		const out = new Set();
		/** @type {string[]} */
		const notes = [];
		/** @type {any} */
		let last = null;
		for (let i = 0; i < parsed.any.length; i++) {
			const r = resolveSelection(fe, object, mode, parsed.any[i], slots, loops);
			if ('error' in r) return { error: '[' + i + '] ' + r.error };
			r.picked.forEach((/** @type {any} */ row) => all.add(row.index));
			r.outOfRange.forEach((/** @type {number} */ n) => out.add(n));
			if (r.note) notes.push(r.note);
			last = r;
		}
		const rows = mode === 'faces' ? last.topo.faces : mode === 'vertices' ? last.topo.vertices : last.topo.edges;
		return { tris: last.tris, topo: last.topo, picked: [...all].sort((a, b) => a - b).map((n) => rows[n]), outOfRange: [...out], ...(notes.length ? { note: notes.join('; ') } : {}) };
	}
	const { tris, partition } = fe.facePartitionOf(object.geometry);
	// 110-named-parts: a part's faces on the mesh as it is NOW (an earlier op of the call may have grown it)
	if (parsed?.base?.part) {
		const partError = bindPart(parsed.base, readParts(object.geometry), tris, lostPartsOf(object.geometry));
		if (partError) return { error: partError };
	}
	const topo = meshTopo(tris, partition, slots);
	const r = pickByWords(topo, mode, parsed, wordContext(object, tris, topo, parsed, slots ?? 0, loops));
	if ('error' in r) return r;
	const rows = mode === 'faces' ? topo.faces : mode === 'vertices' ? topo.vertices : topo.edges;
	return { tris, topo, picked: r.picked.map((i) => rows[i]), outOfRange: r.outOfRange, ...(r.note ? { note: r.note } : {}) };
}

/** what the previous op left selected, on the mesh as it is now @param {any} fe @param {any} object @param {NonNullable<Carry>} carry
 * @returns {{tris: any[], topo: import('./meshWordsCore.js').Topo, picked: any[], outOfRange: number[]}} */
function carriedSelection(fe, object, carry) {
	const { tris, partition } = fe.facePartitionOf(object.geometry);
	const topo = meshTopo(tris, partition);
	if (carry.mode === 'faces') {
		const set = new Set(carry.tris ?? []);
		return { tris, topo, picked: topo.faces.filter((f) => f.tris.length && f.tris.every((/** @type {number} */ t) => set.has(t))), outOfRange: [] };
	}
	const keys = new Set(carry.keys ?? []);
	const rows = carry.mode === 'edges' ? topo.edges : topo.vertices;
	return { tris, topo, picked: rows.filter((r) => keys.has(r.key)), outOfRange: [] };
}

/**
 * 110-arrange (row 13e): the inset fraction that moves the border `distance` metres IN, measured square to the
 * picked region's edges (the mean distance from its middle to each boundary edge, by edge length). Exact on a
 * square or any regular face; faceEdit's insetDistanceToFraction reads the corners and comes up short on a square.
 * Clamped to 0.95, like every inset.
 * @param {any[]} tris @param {number[]} triIndices @param {number} distance
 */
function insetFraction(tris, triIndices, distance) {
	/** @type {Map<string, {a: any, b: any, n: number}>} */
	const edges = new Map();
	for (const t of triIndices) {
		const tri = tris[t];
		for (let k = 0; k < 3; k++) {
			const a = tri[k];
			const b = tri[(k + 1) % 3];
			const ka = vertexKey(a);
			const kb = vertexKey(b);
			const key = ka < kb ? ka + '|' + kb : kb + '|' + ka;
			const e = edges.get(key);
			if (e) e.n++;
			else edges.set(key, { a, b, n: 1 });
		}
	}
	const border = [...edges.values()].filter((e) => e.n === 1);
	if (!border.length) return 0.95;
	const c = new THREE.Vector3();
	let total = 0;
	for (const e of border) {
		const len = e.a.distanceTo(e.b);
		c.addScaledVector(e.a, len / 2).addScaledVector(e.b, len / 2);
		total += len;
	}
	if (total < 1e-9) return 0.95;
	c.divideScalar(total);
	let sum = 0;
	const line = new THREE.Line3();
	const foot = new THREE.Vector3();
	for (const e of border) {
		const len = e.a.distanceTo(e.b);
		line.set(e.a, e.b).closestPointToPoint(c, false, foot);
		sum += c.distanceTo(foot) * len;
	}
	const mean = sum / total;
	return mean < 1e-9 ? 0.95 : Math.min(Math.max(distance / mean, 0), 0.95);
}

/** mesh-tools-tail: the knife's line and the direction it is seen along. `along` = x | y | z, or `normal` = [x, y, z], or both left out =
 * the axis the points spread least in (a line drawn on a face that faces an axis is seen along that axis)
 * @param {any} op @returns {{points: number[][], direction: number[]} | {error: string}} */
export function knifeArgs(op) {
	const pts = op?.points;
	const v3 = (/** @type {any} */ p) => Array.isArray(p) && p.length === 3 && p.every((/** @type {any} */ n) => typeof n === 'number' && Number.isFinite(n) && Math.abs(n) <= 1000);
	if (!Array.isArray(pts) || pts.length < 2 || pts.length > KNIFE_MAX_POINTS || !pts.every(v3))
		return { error: 'knife: points is 2-' + KNIFE_MAX_POINTS + ' corners [x, y, z] of the cut line, object-local (as the preview reports positions)' };
	const a = op.along;
	if (a !== undefined) {
		const axis = ['x', 'y', 'z'].indexOf(String(a).toLowerCase());
		if (axis >= 0) return { points: pts, direction: [0, 1, 2].map((k) => (k === axis ? 1 : 0)) };
		return { error: 'knife: along is "x", "y" or "z" (or give normal: [x, y, z]): the way the line is looked at (everything it crosses seen from there is cut)' };
	}
	const n = op.normal;
	if (n !== undefined) {
		if (v3(n) && n.some((/** @type {number} */ c) => c !== 0)) return { points: pts, direction: n };
		return { error: 'knife: normal is a direction [x, y, z], not all zero: the way the line is looked at' };
	}
	const spread = [0, 1, 2].map((k) => Math.max(...pts.map((/** @type {number[]} */ p) => p[k])) - Math.min(...pts.map((/** @type {number[]} */ p) => p[k])));
	const least = Math.min(...spread);
	const axes = [0, 1, 2].filter((k) => spread[k] - least < 1e-6);
	if (axes.length !== 1) return { error: 'knife: give along ("x", "y" or "z") or normal [x, y, z]: these points do not say which way the line is looked at' };
	return { points: pts, direction: [0, 1, 2].map((k) => (k === axes[0] ? 1 : 0)) };
}
/** mesh-knife-picked: is this knife limited to the picked faces? only_selected says so; left out, the op's own
 * select does (a select written on the knife can only mean "these faces", as on bisect), and a top-level or
 * carried selection does not (those calls cut all the line crosses, as before) @param {any} op */
export const knifeOnlySelected = (op) => (typeof op?.only_selected === 'boolean' ? op.only_selected : op?.select !== undefined);
/** the most corners one knife line takes */
export const KNIFE_MAX_POINTS = 20;

/** null or what it left selected when it ran, else the error
 * @param {any} fe @param {string} uuid @param {any} object @param {MeshMode} mode @param {any} op @param {any[]} picked @param {any[]} tris
 * @param {import('./meshWordsCore.js').Topo} topo
 * @returns {string | null | {kept?: number[] | null, keptKeys?: string[] | null, note?: string, loops?: string[][], pivot?: number[], vertices?: number, soft?: number, created?: {uuid: string, name: string}}} */
function runOp(fe, uuid, object, mode, op, picked, tris, topo) {
	const name = String(op.op);
	if (name === 'transform') {
		// 110-mesh-words: the picked elements' welded vertices, scaled / turned about a pivot, shifted, or along their normals
		const t = parseTransform(op);
		if ('error' in t) return t.error;
		/** @type {Set<number>} */
		const mine = new Set();
		if (mode === 'vertices') picked.forEach((v) => mine.add(v.index));
		else if (mode === 'edges') picked.forEach((e) => e.v.forEach((/** @type {number} */ vi) => mine.add(vi)));
		else {
			const set = new Set(picked.map((f) => f.index));
			topo.vertexFaces.forEach((list, vi) => list.some((f) => set.has(f)) && mine.add(vi));
		}
		const verts = [...mine].map((vi) => topo.vertices[vi]);
		const { moved, pivot } = transformPoints(verts, t);
		/** @type {Map<string, number[]>} */
		const to = new Map(verts.map((v, i) => [v.key, moved[i]]));
		// 110-live-edits: the soft move: the vertices within the falloff go part of the way, about the pick's own pivot
		let soft = 0;
		if (t.falloff) {
			const weights = softWeights(topo, mine, t.falloff);
			const around = [...weights.keys()].map((vi) => topo.vertices[vi]);
			const full = transformPoints(around, { ...t, pivot }).moved;
			around.forEach((v, i) => {
				const w = /** @type {number} */ (weights.get(v.index));
				to.set(v.key, v.position.map((n, k) => n + (full[i][k] - n) * w));
			});
			soft = around.length;
			moved.push(...around.map((v) => /** @type {number[]} */ (to.get(v.key))));
		}
		if (moved.some((p) => p.some((n) => !Number.isFinite(n) || Math.abs(n) > 1000))) return 'transform: that moves a vertex further than 1000 m from the object';
		const before = fe.trisToPositions(tris);
		const out = tris.map((/** @type {any[]} */ tri) =>
			tri.map((v) => {
				const p = to.get(vertexKey(v));
				return p ? new THREE.Vector3(p[0], p[1], p[2]) : v;
			})
		);
		const after = fe.trisToPositions(out);
		if (!fe.commitMeshGeoSnapshot(uuid, before, after)) return 'transform: the edit is too large to sync';
		const keyAt = (/** @type {number[]} */ p) => vertexKey({ x: p[0], y: p[1], z: p[2] });
		const moves = { pivot: pivot.map((n) => Math.round(n * 1000) / 1000 || 0), vertices: verts.length, ...(t.falloff ? { soft } : {}) };
		if (mode === 'faces') return { kept: picked.flatMap((f) => f.tris), ...moves };
		if (mode === 'vertices') return { keptKeys: verts.map((v) => keyAt(/** @type {number[]} */ (to.get(v.key)))), ...moves };
		return { keptKeys: picked.map((e) => edgeKey(keyAt(/** @type {number[]} */ (to.get(topo.vertices[e.v[0]].key))), keyAt(/** @type {number[]} */ (to.get(topo.vertices[e.v[1]].key))))), ...moves };
	}
	if (mode === 'edges' && name === 'delete') {
		// the FACES along the picked edges, whole (the toolbox's edge Delete drops the triangles that use the edge, which
		// leaves the other half of each quad standing)
		const along = new Set(picked.flatMap((e) => e.faces));
		const r = fe.faceOpOnObject(uuid, 'delete', [...along].flatMap((f) => topo.faces[f].tris), {});
		return r.ok ? { kept: null, note: 'deleted the ' + along.size + (along.size === 1 ? ' face' : ' faces') + ' along ' + picked.length + (picked.length === 1 ? ' edge' : ' edges') } : r.error;
	}
	if (mode === 'edges') {
		const r = fe.edgeOpOnObject(uuid, name, picked.map((e) => e.key), { width: op.width, segments: op.segments, profile: op.profile, distance: op.distance, factor: op.factor, amount: op.amount, sharp: op.sharp, seam: op.seam });
		return r.ok ? { keptKeys: r.keptEdges, ...(r.note ? { note: r.note } : {}) } : r.error;
	}
	if (name === 'shear') {
		const set = mode === 'faces' ? new Set(picked.flatMap((f) => f.tris.flatMap((/** @type {number} */ t) => tris[t].map((/** @type {any} */ v) => vertexKey(v))))) : new Set(picked.map((v) => v.key));
		const err = shearOp(fe, uuid, object, op, set, tris);
		// positions only: the triangles keep their indices, so a face pick carries to the next op
		return err ?? (mode === 'faces' ? { kept: picked.flatMap((f) => f.tris) } : null);
	}
	// mesh-tools-tail: the toolbox's Separate (the picked faces become a new object) and Knife (a line of points)
	if (mode === 'faces' && name === 'separate') {
		const r = fe.separateOnObject(uuid, picked.flatMap((f) => f.tris));
		return r.ok ? { kept: null, created: { uuid: r.uuid, name: r.name }, note: r.faces + (r.faces === 1 ? ' face is' : ' faces are') + ' a new object now' } : r.error;
	}
	if (mode === 'faces' && name === 'knife') {
		const k = knifeArgs(op);
		if ('error' in k) return k.error;
		// mesh-knife-picked: limited to the pick with only_selected, or (as bisect) when the op carries its OWN select;
		// a select from the top level or left by an earlier op does not narrow the cut
		const only = knifeOnlySelected(op) ? picked.flatMap((f) => f.tris) : null;
		const r = fe.knifeOnObject(uuid, k.points, k.direction, only);
		return r.ok ? { kept: only ? r.picked : null, note: 'cut ' + r.cut + (r.cut === 1 ? ' triangle' : ' triangles') + ' along ' + (k.points.length - 1) + (k.points.length === 2 ? ' segment' : ' segments') + (only ? ', picked faces only' : '') } : r.error;
	}
	if (mode === 'faces' && (REGION_MESH_OPS.includes(name) || WHOLE_OPS.includes(name))) {
		const r = fe.meshOpOnObject(uuid, name, WHOLE_OPS.includes(name) ? [] : picked.flatMap((f) => f.tris), {
			cuts: op.cuts,
			position: op.amount,
			across: op.across,
			// 110-mesh-words: the loops go around an axis, or cross one edge's ring
			around: op.around,
			through: op.through === undefined ? undefined : (topo.edges[op.through]?.key ?? ''),
			twist: op.twist,
			invert: op.invert,
			thickness: op.distance,
			axis: op.axis,
			keep: op.keep,
			distance: op.distance,
			from: op.from,
			angle: op.angle
		});
		return r.ok ? { kept: r.kept, ...(r.note ? { note: r.note } : {}), ...(r.report ? { report: r.report } : {}), ...(r.loops ? { loops: r.loops } : {}) } : r.error;
	}
	if (mode === 'faces') {
		const triIndices = picked.flatMap((f) => f.tris);
		// 110-arrange (row 13e): inset {distance} is metres (the border travels that far), like bevel's width;
		// amount stays the 0-1 fraction
		let amount = op.distance ?? op.amount;
		if (name === 'inset' && op.distance !== undefined) {
			if (typeof op.distance !== 'number' || !Number.isFinite(op.distance) || op.distance <= 0) return 'inset: distance is metres > 0 (or amount, a fraction 0-1)';
			amount = insetFraction(tris, triIndices, op.distance);
		}
		// fw-mesh-tools (DESIGN 8.3): smooth subdivision's size is known before it runs; refuse with the numbers rather
		// than spend seconds on a result too large to sync
		if (name === 'subdivide_smooth') {
			const levels = Math.max(1, Math.min(Math.round(Number(op.levels ?? 1)) || 1, 3));
			const after = smoothSubdivideTriangles(tris.length, picked.map((f) => f.tris.length), levels);
			const cap = Math.floor(MAX_SNAPSHOT / 9);
			if (after > cap)
				return 'subdivide_smooth: ' + levels + ' level' + (levels > 1 ? 's' : '') + ' on ' + picked.length + (picked.length === 1 ? ' face' : ' faces') + ' would make about ' + after + ' triangles; an edit syncs at most ' + cap + ' — pick fewer faces or fewer levels';
		}
		// mesh-tools-tail: duplicate {offset [x, y, z] | distance along the pick's normal}: the copy lands off its source
		let shift;
		if (name === 'duplicate' && (op.offset !== undefined || op.distance !== undefined)) {
			const o = op.offset;
			if (o !== undefined && !(Array.isArray(o) && o.length === 3 && o.every((/** @type {any} */ n) => typeof n === 'number' && Number.isFinite(n) && Math.abs(n) <= 1000))) return 'duplicate: offset is [x, y, z] in metres, object-local';
			if (o === undefined && !(typeof op.distance === 'number' && Number.isFinite(op.distance) && Math.abs(op.distance) <= 1000)) return 'duplicate: distance is metres along the picked faces\' normal';
			if (o) shift = o;
			else {
				const n = new THREE.Vector3();
				for (const ti of triIndices) n.add(new THREE.Triangle(tris[ti][0], tris[ti][1], tris[ti][2]).getNormal(new THREE.Vector3()));
				if (n.lengthSq() < 1e-9) return 'duplicate: the picked faces have no common normal; give offset [x, y, z]';
				n.normalize().multiplyScalar(op.distance);
				shift = [n.x, n.y, n.z];
			}
		}
		const r = fe.faceOpOnObject(uuid, name, triIndices, {
			shift,
			amount,
			width: op.width,
			segments: op.segments,
			profile: op.profile,
			direction: op.direction,
			levels: op.levels,
			point: op.point,
			normal: op.normal,
			clear: op.clear === undefined ? undefined : BISECT_CLEAR[op.clear],
			fill: op.fill
		});
		return r.ok ? { kept: r.kept, ...(name === 'duplicate' && !shift ? { note: 'the copy lies exactly on its source, so a move or transform after it takes both. To move the copy: undo_last, then duplicate with offset: [x, y, z] or distance (along the normal)' } : {}) } : r.error;
	}
	const keys = picked.map((v) => v.key);
	switch (name) {
		case 'weld':
		case 'move': {
			const before = fe.trisToPositions(tris);
			const set = new Set(keys);
			let target = null;
			if (name === 'weld') {
				if (keys.length < 2) return 'weld: select at least 2 vertices';
				const c = [0, 0, 0];
				for (const v of picked) for (let k = 0; k < 3; k++) c[k] += v.position[k] / picked.length;
				target = c;
			}
			let off = name === 'move' ? op.offset : null;
			if (name === 'move' && !(Array.isArray(off) && off.length === 3 && off.every((/** @type {any} */ n) => typeof n === 'number' && Number.isFinite(n))))
				return 'move: offset [x, y, z] (metres; object-local unless orientation says world, normal or a face)';
			if (name === 'move' && op.orientation !== undefined) {
				// gizmo orientations: the offset in a frame (orientTransform.js). "normal" = the pick's own frame
				const turned = meshOffsetLocal(off, op.orientation, object, objectOf, pickNormalOf(tris, set));
				if ('error' in turned) return turned.error;
				off = turned.offset;
			}
			const out = tris.map((/** @type {any[]} */ t) =>
				t.map((v) => {
					if (!set.has(vertexKey(v))) return v;
					return target ? new THREE.Vector3(...target) : new THREE.Vector3(v.x + off[0], v.y + off[1], v.z + off[2]);
				})
			);
			const after = fe.trisToPositions(out);
			if (!fe.commitMeshGeoSnapshot(uuid, before, after)) return name + ': the edit is too large to sync';
			return null;
		}
		case 'smooth':
			return fe.smoothVertices(uuid, keys, { factor: op.factor, iterations: op.iterations }) ? null : 'smooth: nothing changed';
		case 'dissolve':
			return fe.dissolveVertices(uuid, keys) ? null : 'dissolve: those vertices cannot be dissolved (each needs faces around it to merge)';
		case 'bevel':
			return fe.bevelVertices(uuid, keys, { width: op.width, profile: op.profile, segments: op.segments })
				? null
				: 'bevel: nothing to bevel (a vertex needs at least three faces around it)';
		case 'delete':
			return fe.deleteVertices(uuid, keys) ? null : 'delete: refused (nothing uses them, or it would delete every face)';
		case 'connect':
			if (keys.length !== 2) return 'connect: select exactly 2 vertices of one face';
			return fe.connectVertices(uuid, keys) ? null : 'connect: the two vertices do not share a face';
		case 'create_face': {
			if (picked.length < 3 || picked.length > 4) return 'create_face: select 3 or 4 vertices';
			const verts = picked.map((v) => ({ x: v.position[0], y: v.position[1], z: v.position[2] }));
			return fe.createFaceFromVerts(uuid, verts) ? null : 'create_face: the face could not be made';
		}
		default:
			return 'unknown vertex op "' + name + '"';
	}
}

/** an object's own vertices in WORLD metres, as a box @param {any} object */
function worldBoundsOf(object) {
	object.updateWorldMatrix(true, false);
	const box = new THREE.Box3().setFromBufferAttribute(object.geometry.attributes.position).applyMatrix4(object.matrixWorld);
	const r = (/** @type {number} */ n) => Math.round(n * 1000) / 1000 || 0;
	return box.isEmpty() ? null : { min: box.min.toArray().map(r), max: box.max.toArray().map(r) };
}

/**
 * 110 (110-data-eyes): edit_mesh {object, summary: true}: the mesh as facts (meshFactsCore.js), no lists.
 * @param {any} object @param {string} uuid
 */
async function meshSummaryTool(object, uuid) {
	const fe = await import('$lib/faceEdit');
	const { materialsOf } = await import('$lib/materialsHandler');
	const { tris, partition } = fe.facePartitionOf(object.geometry);
	const materials = materialsOf(object);
	object.updateWorldMatrix(true, false);
	const box = new THREE.Box3().setFromBufferAttribute(object.geometry.attributes.position).applyMatrix4(object.matrixWorld);
	const r = (/** @type {number} */ n) => Math.round(n * 1000) / 1000 || 0;
	const hand = !!(object.userData?.faceEdited || object.userData?.vertexEdited || object.geometry.userData?.__topo);
	const facts = await meshFacts(tris, partition, {
		uuid,
		name: object.name || object.type,
		// the slot a triangle draws with (its `mi` tag; one slot = everything is slot 0)
		slotOf: (tri) => (materials.length > 1 && Number.isInteger(tri?.mi) && tri.mi >= 0 && tri.mi < materials.length ? tri.mi : 0),
		slotNames: materials.map((/** @type {any} */ m, /** @type {number} */ i) => m?.name || 'slot ' + i),
		shading: object.userData?.shading === 'smooth' ? 'smooth' : 'flat',
		primitive: !hand && object.userData?.geometryParams?.gtype ? String(object.userData.geometryParams.gtype) : null,
		world: box.isEmpty() ? null : { min: box.min.toArray().map(r), max: box.max.toArray().map(r) }
	});
	// mesh-ai-subdiv: the Subdivision property, when the object has one (the counts above are the cage's)
	const sd = subdivOf(object);
	const mods = modifiersOf(object); // modifier-stack: the stored stack too
	return (sd || mods) && facts && !('error' in facts) ? { ...facts, ...(sd ? { subdivision: sd } : {}), ...(mods ? { modifiers: mods } : {}) } : facts;
}

/** @param {any} args */
// ---- 110-mesh-session: edit_mesh {session} = the edit in the PERSON'S OWN Edit Mesh ------------------------------
// In the person's tab (the connector) the call opens Edit Mesh on the object, sets the element mode the way the
// toolbox's mode tabs do, lights each op's pick as the person's own pick is lit, then runs the op (the same kernel
// operators; the session re-derives itself on the geometry swap, meshGeoApply's faceSessionSwap). The local agent has
// no person at its tab: there `session` is a note and the edit runs as before.

/** the words `session` takes */
const SESSION_WORDS = ['open', 'keep', 'close'];
/** fw-mesh-tools T1: the words `view` takes (the toolbox's mode tabs) @type {MeshMode[]} */
const VIEW_WORDS = ['faces', 'edges', 'vertices'];

/** the mode the person's Edit Mesh shows on `uuid`, or null when it is not open there @param {any} fe @param {any} me @param {string} uuid
 * @returns {MeshMode | null} */
function sessionModeOf(fe, me, uuid) {
	if (get(fe.faceEditObject) === uuid) return get(fe.faceEditSubmode) === 'edges' ? 'edges' : 'faces';
	return get(me.editingObject) === uuid ? 'vertices' : null;
}
/** how long a pick stays lit before its op runs, so the person sees what is about to change */
const SESSION_BEAT_MS = 350;
const beat = () => new Promise((r) => setTimeout(r, SESSION_BEAT_MS));
/** @param {string} uuid */
const nameOfObject = (uuid) => String(objectOf(uuid)?.name || uuid);

/** why Edit Mesh cannot open on `uuid` in the person's tab now, or null (show's refusals: Play, a headset, their hands)
 * @param {any} fe @param {any} me @param {string} uuid */
function sessionRefusal(fe, me, uuid) {
	if (get(isLocked) === true) return 'the person is playing (Play mode): Edit Mesh belongs to Edit. Nothing changed. Ask them to press Esc, then call again';
	/** @type {any} */
	const r = get(globalRenderer);
	if (r?.xr?.isPresenting || get(isVRMode)) return 'the person is in a VR headset: edit_mesh does not open their Edit Mesh there. Nothing changed. Call without session to make the edit without it';
	if (get(specatorMode)) return "the person is watching someone else's view: ask them to press Exit first. Nothing changed";
	if (/** @type {any} */ (get(TControls))?.dragging) return 'the person is dragging something: call again in a moment. Nothing changed';
	if (get(marqueeRect)) return 'the person is selecting with a box: call again in a moment. Nothing changed';
	const open = get(fe.faceEditObject) ?? get(me.editingObject);
	if (open && open !== uuid) return 'the person has Edit Mesh open on another object (' + nameOfObject(String(open)) + '): their session is left alone. Nothing changed. Edit that object, or ask them to press Done';
	return null;
}

/** open (or switch) the person's Edit Mesh on `uuid` in `mode`, as the toolbox's mode tabs do; null or why not
 * @param {any} fe @param {any} me @param {string} uuid @param {MeshMode} mode */
function sessionInMode(fe, me, uuid, mode) {
	if (mode === 'vertices') {
		if (get(me.editingObject) === uuid) return null;
		if (get(fe.faceEditObject)) {
			fe.stashSelections();
			fe.exitFaceEdit();
		}
		me.enterEditMode(uuid);
		return get(me.editingObject) === uuid ? null : 'Edit Mesh did not open on it in vertices (the tab says why)';
	}
	if (get(fe.faceEditObject) !== uuid) {
		if (get(me.editingObject)) me.exitEditMode();
		fe.enterFaceEdit(uuid);
		if (get(fe.faceEditObject) !== uuid) return 'Edit Mesh did not open on it (over the face edit limit, or held by another person: the tab says which)';
	}
	fe.setFaceSubmode(mode === 'edges' ? 'edges' : 'faces');
	return null;
}

/** light `picked` (rows of `mode`) in the open session @param {any} fe @param {MeshMode} mode @param {any[]} picked */
function lightPick(fe, mode, picked) {
	fe.showSessionPick(mode, mode === 'faces' ? picked.flatMap((f) => f.tris) : mode === 'edges' ? picked.map((e) => e.key) : picked.map((v) => v.position));
}

/** Done, as the toolbox's Done: both element sessions leave and the session seals into ONE undo step @param {any} fe @param {any} me */
async function closeSession(fe, me) {
	me.exitEditMode();
	fe.exitFaceEdit();
	const { sealEditHistorySession } = await import('$lib/editSession');
	sealEditHistorySession();
}

/**
 * The person's own pick in Edit Mesh as edit_mesh numbers it (the partition's faces, the real edges, the welded
 * vertices), or null when no session is open. ui_state.editing and select {picked: true} read it.
 * @param {any} fe
 * @returns {{uuid: string, object: any, mode: MeshMode, topo: import('./meshWordsCore.js').Topo, picked: number[]} | null}
 */
function personPick(fe) {
	const faceUuid = get(fe.faceEditObject);
	const vertexPick = faceUuid ? null : fe.vertexSessionPick();
	const uuid = faceUuid ?? vertexPick?.uuid ?? null;
	if (!uuid) return null;
	const object = objectOf(String(uuid));
	if (!object?.geometry?.attributes?.position) return null;
	const { tris, partition } = fe.facePartitionOf(object.geometry);
	const topo = meshTopo(tris, partition);
	/** @type {MeshMode} */
	const mode = faceUuid ? (get(fe.faceEditSubmode) === 'edges' ? 'edges' : 'faces') : 'vertices';
	/** @type {number[]} */
	let picked = [];
	if (mode === 'faces') {
		const sel = new Set(get(fe.faceEditSelectedTris));
		picked = topo.faces.filter((f) => f.tris.length && f.tris.every((t) => sel.has(t))).map((f) => f.index);
	} else if (mode === 'edges') {
		picked = /** @type {number[]} */ (get(fe.edgeEditSelected).map((/** @type {string} */ k) => topo.edgeAt.get(k)).filter((/** @type {any} */ i) => i !== undefined));
	} else {
		const at = new Map(topo.vertices.map((v) => [v.key, v.index]));
		const keys = (vertexPick?.positions ?? []).map((/** @type {number[]} */ p) => vertexKey({ x: p[0], y: p[1], z: p[2] }));
		picked = /** @type {number[]} */ ([...new Set(keys.map((/** @type {string} */ k) => at.get(k)))].filter((i) => i !== undefined));
	}
	picked.sort((a, b) => a - b);
	return { uuid: String(uuid), object, mode, topo, picked };
}

/** select {picked: true} = the person's own pick (in their mode) as indices; the other words go on from it
 * @param {any} sel @param {ReturnType<typeof personPick>} pick @param {string} uuid @param {string} where */
function theirPick(sel, pick, uuid, where) {
	if (!sel || typeof sel !== 'object' || sel.picked === undefined) return sel;
	if (sel.picked !== true) return { error: where + 'select.picked: true (what the person has picked in Edit Mesh; ui_state.editing shows it)' };
	if (!pick || pick.uuid !== uuid) return { error: where + 'select.picked: the person has no Edit Mesh open on this object' + (pick ? ' (it is open on ' + nameOfObject(pick.uuid) + ')' : '') + '; ui_state.editing says what they have open' };
	if (sel.mode !== undefined && sel.mode !== pick.mode) return { error: where + 'select.picked: their pick is ' + pick.mode + ', not ' + sel.mode };
	if (!pick.picked.length) return { error: where + 'select.picked: the person has nothing picked (' + pick.mode + ' mode)' };
	const { picked: _p, ...rest } = sel;
	return { ...rest, mode: pick.mode, indices: pick.picked };
}

/** the open played call's batch closer (edit_mesh {play}), for the dispatcher's finally @type {(() => void) | null} */
let openPlayBatches = null;

/** every op name edit_mesh has, whatever the mode */
const ALL_MESH_OPS = [...new Set([...FACE_OPS, ...VERTEX_OPS, ...EDGE_OPS])];

/** the meshes under a group, for the "not a mesh" refusal @param {any} object @returns {string} */
function childMeshesText(object) {
	/** @type {string[]} */
	const out = [];
	object.traverse?.((/** @type {any} */ o) => {
		if (o !== object && o.isMesh && o.geometry?.attributes?.position && out.length < 5) out.push(o.uuid + (o.name ? ' "' + String(o.name).slice(0, 30) + '"' : ''));
	});
	return out.length ? ': ' + out.slice(0, 4).join(', ') + (out.length > 4 ? ', …' : '') : '';
}

/**
 * edit-mesh-hints: the near-miss shapes (meshWordsCore: easeSelect, easeOps) are read or refused with the right shape
 * BEFORE the edit's own checks; what was read rides on the answer as `read`, so the next call can use the real form.
 * @param {any} args @param {{person?: boolean, personTab?: boolean}} [opts] person = the in-app assistant, personTab = the connector
 */
async function editMeshTool(args, opts) {
	/** @type {string[]} */
	const read = [];
	const next = { ...args };
	// one op at the top level ({object, op: "extrude", distance: 1}) used to answer a preview: "nothing changed"
	if (next.ops === undefined) {
		const lone = ['operations', 'operation', 'op'].find((k) => next[k] !== undefined);
		if (lone) {
			const { object: _o, uuid: _u, select: _s, [lone]: given, ...rest } = next;
			const eased = easeOps(lone === 'op' && typeof given === 'string' ? { op: given, ...rest } : given, ALL_MESH_OPS);
			return { error: 'ops: the edits go in a list named ops, ' + ('error' in eased ? eased.error.replace(/^ops[^:]*: /, '') : 'write ops: ' + JSON.stringify(eased.ops).slice(0, 200)) };
		}
	}
	const eased = easeOps(next.ops, ALL_MESH_OPS);
	if ('error' in eased) return { error: eased.error };
	read.push(...eased.read);
	if (next.ops !== undefined && next.ops !== null) next.ops = eased.ops;
	if (next.select !== undefined) {
		const s = easeSelect(next.select, 'select');
		if ('error' in s) return { error: s.error };
		if (s.read) read.push(s.read);
		next.select = s.select;
	}
	if (Array.isArray(next.ops))
		for (let i = 0; i < next.ops.length; i++) {
			if (next.ops[i]?.select === undefined) continue;
			const s = easeSelect(next.ops[i].select, 'ops[' + i + '].select');
			if ('error' in s) return { error: s.error };
			if (s.read) read.push(s.read);
			if (s.select !== next.ops[i].select) next.ops[i] = { ...next.ops[i], select: s.select };
		}
	const answer = await editMeshRun(next, opts);
	return read.length && answer && typeof answer === 'object' && !answer.error ? { ...answer, read } : answer;
}

/** @param {any} args @param {{person?: boolean, personTab?: boolean}} [opts] */
async function editMeshRun(args, opts) {
	const uuid = String(args?.object ?? args?.uuid ?? '');
	// Q10 part 2: this caller's last commit of the mesh was replaced by a peer's of the same moment: say so with this answer
	const replacedBefore = meshReplacedNote(uuid, 120000);
	const object = objectOf(uuid);
	if (!object) {
		const want = String(args?.object ?? args?.uuid ?? '').trim().toLowerCase();
		/** @type {{uuid: string, name: string, mesh: boolean}[]} */
		const named = [];
		if (want) get(objectsGroup)?.traverse((/** @type {any} */ o) => { if (o.name && String(o.name).toLowerCase() === want) named.push({ uuid: o.uuid, name: o.name, mesh: !!(o.isMesh && o.geometry?.attributes?.position) }); });
		return { error: objectNameRefusal(args?.object ?? args?.uuid, named) };
	}
	if (!object.isMesh || !object.geometry?.attributes?.position) return { error: 'object: not a mesh (a group or a light has no faces) — pick one of its child meshes' + childMeshesText(object) };
	// 110-live-edits: a word steers the play on this mesh (it only changes what this tab SHOWS, never the mesh)
	if (typeof args.play === 'string') {
		if (!PLAY_WORDS.includes(args.play)) return { error: 'play: ' + PLAY_WORDS.join(', ') + ' (steer the edit playing on this mesh), or {seconds, speed, step} with ops to play them' };
		if (Array.isArray(args.ops) && args.ops.length) return { error: 'play: a word steers the play already running; to play new ops give play {seconds, speed, step}' };
		const now = controlEditPlay(uuid, args.play);
		return { object: uuid, play: now ?? { state: 'none' }, ...(now ? {} : { note: 'nothing is playing on this mesh (a play ends when its last step lands, on an undo or on another edit)' }) };
	}
	/** @type {{seconds: number, speed: number, step: boolean} | null} */
	let playing = null;
	if (args.play !== undefined && args.play !== false) {
		const p = parsePlay(args.play);
		if ('error' in p) return { error: p.error };
		if (!(Array.isArray(args.ops) && args.ops.length)) return { error: 'play: give the ops to play (each op is one step; transform with a falloff = a soft move)' };
		playing = p;
	}
	const lock = lockSkip(uuid, object);
	if (lock) return { error: lock, skipped: lock };
	const sessionWord = args.session;
	if (sessionWord !== undefined && !SESSION_WORDS.includes(sessionWord))
		return { error: 'session: "open" (Edit Mesh opens in the person\'s tab and stays open), "keep" (the same; with no select the ops start from THEIR pick) or "close" (Done at the end), got ' + JSON.stringify(sessionWord).slice(0, 40) };
	// the local agent has no person at its tab: the edit runs as it always did, and the answer says so
	const inTab = sessionWord !== undefined && !!(opts?.person || opts?.personTab);
	const tabNote = sessionWord !== undefined && !inTab ? 'session: Edit Mesh opens only in the person\'s own tab (the connector); this edit ran without one' : null;
	const ops = Array.isArray(args.ops) ? args.ops.slice() : [];
	if (ops.length > MAX_OPS) return { error: 'ops: at most ' + MAX_OPS + ' per call' };
	// 110: mesh facts as data: what the mesh is made of, in place of the face-by-face list (changes nothing)
	// fw-mesh-tools T5: with ops, summary = the facts AFTER the edit, in the same answer (one round trip less)
	const summaryAfter = (args.summary === true || args.ask === 'summary') && ops.length > 0;
	if ((args.summary === true || args.ask === 'summary') && !summaryAfter) return meshSummaryTool(object, uuid);
	// fw-mesh-tools T4: onError "skip" = a failing op is taken back ALONE and the call goes on; "stop" (default) = all or nothing
	const onError = args.onError ?? 'stop';
	if (onError !== 'stop' && onError !== 'skip') return { error: 'onError: "stop" (default: one failing op takes the whole call back) or "skip" (that op alone is taken back, the rest stay), got ' + JSON.stringify(onError).slice(0, 30) };
	// fw-mesh-tools T1 (owner Q26, 6 Dec: ON by default): keepMode = the person's Edit Mesh stays in the mode THEY chose (an op in another mode runs
	// without switching their tab or lighting its pick there); view = the mode tab their Edit Mesh shows
	if (args.keepMode !== undefined && typeof args.keepMode !== 'boolean') return { error: 'keepMode: true (default: their Edit Mesh stays in the mode they chose) or false (their tab follows each op)' };
	if (args.view !== undefined && !VIEW_WORDS.includes(args.view)) return { error: 'view: ' + VIEW_WORDS.join(' | ') + ' (the mode tab the person\'s Edit Mesh shows), got ' + JSON.stringify(args.view).slice(0, 30) };
	const fe = await import('$lib/faceEdit');
	const me = inTab ? await import('$lib/meshEdit') : null;
	if (me) {
		const why = sessionRefusal(fe, me, uuid);
		if (why) return { error: why, refused: true };
	}
	/** @type {MeshMode | null} the mode the person's tab shows through this call (null = each op's own, as before) */
	const shown = !me ? null : args.view ?? (args.keepMode !== false ? sessionModeOf(fe, me, uuid) : null);
	/** @param {MeshMode} mode */
	const inMode = (mode) => sessionInMode(fe, /** @type {any} */ (me), uuid, shown ?? mode);
	/** @param {MeshMode} mode @param {any[]} picked */
	const light = (mode, picked) => {
		if (!shown || shown === mode) lightPick(fe, mode, picked);
	};
	// select {picked: true}, and "keep" with no select: start from what the PERSON has picked in Edit Mesh
	const theirs = inTab || args.select?.picked !== undefined || ops.some((/** @type {any} */ op) => op?.select?.picked !== undefined) ? personPick(fe) : null;
	if (sessionWord === 'keep' && inTab && args.select === undefined && theirs?.uuid === uuid && theirs.picked.length) args = { ...args, select: { picked: true } };
	{
		const top = theirPick(args.select, theirs, uuid, '');
		if (top?.error) return { error: top.error };
		if (top !== args.select) args = { ...args, select: top };
		for (let i = 0; i < ops.length; i++) {
			const s = theirPick(ops[i]?.select, theirs, uuid, 'ops[' + i + '].');
			if (s?.error) return { error: s.error };
			if (s !== ops[i]?.select) ops[i] = { ...ops[i], select: s };
		}
	}
	// "close" alone = Done on the session that is open on it
	if (me && sessionWord === 'close' && !ops.length && args.select === undefined) {
		const open = get(fe.faceEditObject) === uuid || get(me.editingObject) === uuid;
		if (open) await closeSession(fe, me);
		return { object: uuid, session: { open: false }, note: open ? 'Edit Mesh closed (Done): the session is one undo step' : 'Edit Mesh was not open on it; nothing changed' };
	}
	/** the person's Edit Mesh after the call (ui_state.editing's block), or closed */
	/** @param {boolean} [rowsAbove] fw-mesh-tools T8: the answer already lists the rows: session.picked keeps its count only */
	const sessionAnswer = async (rowsAbove = false) => {
		if (!me) return tabNote ? { note: tabNote } : {};
		if (sessionWord === 'close') {
			await closeSession(fe, me);
			return { session: { open: false } };
		}
		const view = await meshEditingView();
		if (view && rowsAbove && view.picked && typeof view.picked === 'object') {
			const { items: _i, more: _m, next: _n, ...rest } = /** @type {any} */ (view.picked);
			view.picked = rest;
		}
		return { session: view ? { open: true, ...view } : { open: false } };
	};
	await fe.loadKernelOps(); // 99 K4: the face operators run on the lazy kernel chunk
	// 107b-faces: select {slot} = the faces a material slot draws (an id or a name is this object's own)
	const { materialsOf } = await import('$lib/materialsHandler');
	const slots = materialsOf(object).length;
	// 110-named-parts: select {part} = the faces of a part saved on this mesh (checked here, bound again per op)
	/** @param {any} parsed @returns {string | null} */
	const bind = (parsed) => (parsed?.any ? (parsed.any.map(bindOne).find(Boolean) ?? null) : bindOne(parsed));
	const bindOne = (/** @type {any} */ parsed) =>
		bindSlot(parsed?.base, slots, (ref) => slotIndexOf(materialsOf(object), ref)) ??
		(parsed?.base?.part ? bindPart(parsed.base, readParts(object.geometry), fe.facePartitionOf(object.geometry).tris, lostPartsOf(object.geometry)) : null);
	// 110-mesh-words: "edges" is a mode (it used to be read as faces without a word); anything else is said
	const topMode = Array.isArray(args.select) ? args.select[0]?.mode : args.select?.mode;
	/** @param {any} s the op's own select @param {any} op @returns {MeshMode} */
	const modeOf = (s, op) => {
		const m = (Array.isArray(s) ? s[0]?.mode : s?.mode) ?? topMode;
		if (SELECT_MODES.includes(m)) return m;
		if (op && !FACE_OPS.includes(op.op)) {
			if (VERTEX_OPS.includes(op.op)) return 'vertices';
			if (EDGE_OPS.includes(op.op)) return 'edges';
		}
		return 'faces';
	};
	/** the top-level select as each mode reads it, checked once per mode @type {Map<MeshMode, any>} */
	const topParsed = new Map();
	const topSel = (/** @type {MeshMode} */ mode) => {
		if (args.select === undefined) return null;
		if (!topParsed.has(mode)) {
			const parsed = parseSelectWords(args.select, mode);
			const slotError = 'error' in parsed ? null : bind(parsed);
			topParsed.set(mode, slotError ? { error: slotError } : parsed);
		}
		return topParsed.get(mode);
	};
	// 110-named-parts: save / forget / rename a part, or the app's own guess; none of them runs ops
	if (args.name !== undefined || args.forget !== undefined || args.parts !== undefined) {
		if (ops.length) return { error: 'name / forget / parts: not with ops in the same call (edit first, then name the faces)' };
		return partsCall(fe, uuid, object, args, topSel, slots);
	}
	// no ops = a preview: what the selection picks (or the whole mesh), so the next call can aim
	if (!ops.length) {
		const mode = modeOf(null, null);
		const top = topSel(mode);
		if (top && 'error' in top) return { error: top.error };
		const { tris, partition } = fe.facePartitionOf(object.geometry);
		const topo = meshTopo(tris, partition, slots);
		const { faces, vertices } = topo;
		const counts = { faceCount: faces.length, vertexCount: vertices.length, edgeCount: topo.edges.length };
		const note = 'nothing changed — pass ops to edit';
		// 110-mesh-session: in the person's tab the preview opens Edit Mesh in that mode and lights what the select picks
		if (me) {
			const why = inMode(mode);
			if (why) return { error: why };
		}
		if (!top) return { object: uuid, ...previewOf(faces, vertices, slots > 1, { from: args.from, limit: args.limit }), edgeCount: topo.edges.length, ...partsOfSummary(object, tris, partition, materialsOf(object)), note, ...(await sessionAnswer(true)) };
		const r = pickByWords(topo, mode, top, wordContext(object, tris, topo, top, slots, []));
		if ('error' in r) return { error: r.error };
		if (me && !r.outOfRange.length) light(mode, r.picked.map((i) => (mode === 'faces' ? faces : mode === 'edges' ? topo.edges : vertices)[i]));
		object.updateWorldMatrix(true, false);
		const v = new THREE.Vector3();
		const pick = describePick(topo, mode, r.picked, { from: args.from, limit: args.limit, slotted: slots > 1, toWorld: (p) => v.set(p[0], p[1], p[2]).applyMatrix4(object.matrixWorld).toArray() });
		// the pick as data (110-mesh-words): an edge pick, a pick by words and a paged read answer with it alone
		if (mode === 'edges' || top.wordy || args.from !== undefined || args.limit !== undefined) {
			if (r.outOfRange.length) return { error: 'select: ' + mode + ' ' + r.outOfRange.slice(0, 5).join(', ') + ' do not exist (the mesh has ' + (mode === 'faces' ? faces.length : mode === 'edges' ? topo.edges.length : vertices.length) + ')' };
			return { object: uuid, picked: pick, ...counts, note: (r.note ? r.note + '. ' : '') + note, ...(await sessionAnswer(true)) };
		}
		const pf = applySelect(faces, top.base, (f) => f.centroid).picked;
		// a slot is a face's: the vertices it picks are those of the picked faces
		const corners = new Set(pf.flatMap((f) => f.tris.flatMap((/** @type {number} */ t) => tris[t].map((/** @type {any} */ c) => vertexKey(c)))));
		const pv = top.base.slotIndex !== null ? vertices.filter((c) => corners.has(c.key)) : applySelect(vertices, top.base, (c) => c.position).picked;
		const { items: _items, more: _more, next: _next, ...summary } = /** @type {any} */ (pick);
		return { object: uuid, selected: previewOf(pf, pv, slots > 1, { from: args.from, limit: args.limit }), picked: summary, ...counts, note, ...(await sessionAnswer(true)) };
	}
	// 107: every op is checked BEFORE any runs (shape, select, the op's mode), so a typo changes nothing
	/** @type {any[]} each op's parsed select (107b-faces: bound to this object's slots once) */
	const sels = [];
	for (let i = 0; i < ops.length; i++) {
		const op = ops[i];
		if (!op || typeof op.op !== 'string') return { error: 'ops[' + i + ']: {op: "extrude", distance: 0.5} …' };
		const mode = modeOf(op.select ?? null, op);
		const badMode = op.select?.mode ?? topMode;
		if (badMode !== undefined && !SELECT_MODES.includes(badMode)) return { error: (op.select?.mode !== undefined ? 'ops[' + i + '].' : '') + 'select.mode: "faces" (the default), "vertices" or "edges", got ' + JSON.stringify(badMode).slice(0, 40) };
		/** @type {any} */
		let sel = null;
		if (op.select !== undefined) {
			sel = parseSelectWords(op.select, mode);
			if ('error' in sel) return { error: 'ops[' + i + '].' + sel.error };
			const slotError = bind(sel);
			if (slotError) return { error: 'ops[' + i + '].' + slotError };
		} else {
			sel = topSel(mode);
			if (sel && 'error' in sel) return { error: sel.error };
		}
		sels.push(sel);
		if (mode === 'vertices' && sel?.base && sel.base.slotIndex !== null && sel.base.slotIndex !== undefined)
			return { error: 'ops[' + i + ']: select.slot picks faces; a vertex op takes indices, normal or box' };
		const allowed = OPS_OF[mode];
		if (!allowed.includes(op.op)) {
			// edit-mesh-hints: a name the tool does not have ("Extrude Faces", "scale") gets what to write instead
			const hint = ALL_MESH_OPS.includes(op.op) ? '' : opNameHint(op.op, ALL_MESH_OPS);
			return { error: 'ops[' + i + ']: "' + op.op + '" is not a ' + mode + ' op' + (hint ? '; ' + hint + '. ' + mode + ' ops' : ' — ' + mode) + ': ' + allowed.join(', ') };
		}
		if (op.op === 'transform') {
			const t = parseTransform(op);
			if ('error' in t) return { error: 'ops[' + i + '] ' + t.error };
		}
		// fw-mesh-tools T6: subdivide makes ONE cut; a cuts count used to be dropped without a word
		if (op.op === 'subdivide' && op.cuts !== undefined && op.cuts !== 1)
			return { error: 'ops[' + i + '] subdivide: one cut each time (' + (mode === 'edges' ? 'a vertex at the middle of each edge' : 'each quad into four') + '); cuts is not taken. Repeat the op for more (twice = each quad into 16), or loop_cut {cuts} for parallel cuts' };
		if (op.op === 'bisect' && op.clear !== undefined && !BISECT_CLEAR[op.clear]) return { error: 'ops[' + i + '] bisect: clear is "above" (= "outer", the side the normal points to) or "below" (= "inner", behind it), got ' + JSON.stringify(op.clear).slice(0, 30) };
		if (op.op === 'knife') {
			const k = knifeArgs(op);
			if ('error' in k) return { error: 'ops[' + i + '] ' + k.error };
			if (op.only_selected !== undefined && typeof op.only_selected !== 'boolean') return { error: 'ops[' + i + '] knife: only_selected is true (cut the picked faces alone) or false (all the line crosses)' };
		}
		if (op.op === 'loop_cut') {
			if (op.around !== undefined && !['x', 'y', 'z'].includes(String(op.around).toLowerCase())) return { error: 'ops[' + i + '] loop_cut: around is "x", "y" or "z" (the object\'s own axis the loops go around)' };
			if (op.through !== undefined && !(Number.isInteger(op.through) && op.through >= 0)) return { error: 'ops[' + i + '] loop_cut: through is the number of an edge the loops cross (from a preview with select mode "edges")' };
		}
		if (op.op === 'subdivision') {
			const e = subdivisionOpError(op);
			if (e) return { error: 'ops[' + i + '] ' + e };
		}
		if (op.op === 'modifier') {
			const e = modifierOpError(op);
			if (e) return { error: 'ops[' + i + '] ' + e };
		}
		// the first op has nothing to go on with; a later one may continue on the previous op's selection
		if (!sel && i === 0 && !WHOLE_OPS.includes(op.op) && !cutsAlong(op)) return { error: 'ops[0]: no selection — give select (top level or on the op)' };
	}
	const start = fe.facePartitionOf(object.geometry);
	const trianglesBefore = start.tris.length;
	const before = { counts: { faces: start.partition.length, vertices: new Set(start.tris.flatMap((/** @type {any[]} */ t) => t.map((c) => vertexKey(c)))).size, triangles: trianglesBefore }, bounds: worldBoundsOf(object) };
	// 110-live-edits: a played call is ONE undo step and ONE wire envelope (a session already seals into one step at Done)
	const ownBatch = !!playing && !me && !historyBatchOpen();
	if (ownBatch) beginHistoryBatch();
	if (playing) beginWireBatch();
	let closed = false;
	const closeBatches = () => {
		if (!playing || closed) return;
		closed = true;
		openPlayBatches = null;
		if (ownBatch) endHistoryBatch('AI: edit_mesh (played)');
		endWireBatch();
	};
	openPlayBatches = closeBatches;
	/** the shape before the first op and after each op, for the play */
	// a mesh too big to play copies no frames at all (each frame is a copy of every vertex)
	const tooBig = playing ? playTooBig(object.geometry) : null;
	const framing = !!playing && !tooBig;
	const frames = framing ? [geometryFrame(object.geometry)] : [];
	/** @type {string[]} */
	const labels = [];
	const mark = historyMark();
	/** @type {any[]} */
	const done = [];
	/** what the last op left selected @type {Carry} */
	let carry = null;
	/** the loops the last loop cut made, as edge keys (select.newLoop) @type {string[][]} */
	let loops = [];
	/** @type {boolean | null} 110-defects (10): the shading a `shading` op asked for */
	let shade = null;
	/** the op being run (-1 = none) */
	let current = -1;
	/** @type {{op: number, error: string}[]} fw-mesh-tools T4: the ops onError "skip" took back */
	const skipped = [];
	/** the mark before the op being run (onError "skip" takes back to it) */
	let opMark = mark;
	/** a failed op takes the WHOLE call back (107): never ok:false with a changed mesh; with onError "skip" only that op
	 * (null = skipped, go on) @param {string} error @param {boolean} [hard] a refusal that stops the call even with skip */
	const fail = (error, hard = false) => {
		if (onError === 'skip' && current >= 0 && !hard) {
			rollbackTo(opMark);
			skipped.push({ op: current, error });
			carry = null;
			return null;
		}
		const r = failed(uuid, done, error, done.length ? rollbackTo(mark) : true);
		closeBatches();
		// a lit pick of a mesh that was taken back would point at nothing
		if (me) light(get(fe.faceEditObject) ? (get(fe.faceEditSubmode) === 'edges' ? 'edges' : 'faces') : 'vertices', []);
		return r;
	};
	for (let i = 0; i < ops.length; i++) {
		const op = ops[i];
		const sel = sels[i];
		current = i;
		opMark = historyMark();
		let mode = modeOf(op.select ?? null, op);
		// an op with no select of its own goes on with what the last op left selected (the extruded cap, the
		// inset's inner face, the new band of a loop cut, an extruded edge's new rim), like Edit Mesh — with or without a
		// top-level select; otherwise the select is read again
		const live = objectOf(uuid) ?? object;
		// 107b-small: a whole-mesh op needs no selection (and leaves none to go on with)
		// 110-defects (10): the person's Smooth shading button, applied once the whole call has gone through
		if (op.op === 'shading') {
			if (typeof op.smooth !== 'boolean') { const f = fail('ops[' + i + '] shading: smooth true (rounded) or false (flat facets)'); if (f) return f; continue; }
			shade = op.smooth;
			done.push({ op: 'shading', smooth: op.smooth });
			continue;
		}
		// mesh-ai-subdiv: the Subdivision property (or its Apply), in the call's order and in its one undo step
		if (op.op === 'subdivision') {
			const res = subdivisionOp(fe, uuid, live, op);
			if (typeof res === 'string') return fail('ops[' + i + '] ' + res);
			carry = null;
			done.push({ op: 'subdivision', ...res });
			if (framing && res.applied) keepFrame(frames, labels, geometryFrame(objectOf(uuid)?.geometry), 'subdivision');
			continue;
		}
		// modifier-stack: the Modifiers stack (or its Apply), in the call's order and in its one undo step
		if (op.op === 'modifier') {
			const res = await modifierOp(uuid, live, op);
			if (typeof res === 'string') return fail('ops[' + i + '] ' + res);
			carry = null;
			done.push({ op: 'modifier', ...res });
			if (framing && res.applied) keepFrame(frames, labels, geometryFrame(objectOf(uuid)?.geometry), 'modifier');
			continue;
		}
		if (WHOLE_OPS.includes(op.op)) {
			const res = foldedOp(uuid, live, () => runOp(fe, uuid, live, 'faces', op, [], [], /** @type {any} */ (null)));
			// fw-mesh-tools T4: a whole-mesh op with nothing to do is a note, not a failure that takes the call back
			if (typeof res === 'string' && /already point outward/.test(res)) {
				done.push({ op: op.op, note: 'nothing to do: ' + res.replace(/^[a-z_]+: /, '') });
				continue;
			}
			if (typeof res === 'string') { const f = fail('ops[' + i + '] ' + res); if (f) return f; continue; }
			carry = null;
			done.push({ op: op.op, ...(res?.note ? { note: res.note } : {}), ...(res?.report ? { report: res.report } : {}) });
			if (framing) keepFrame(frames, labels, geometryFrame(objectOf(uuid)?.geometry), op.op);
			continue;
		}
		/** @type {NonNullable<Carry> | null} */
		const held = op.select === undefined ? carry : null;
		// 110-mesh-words: what was left selected may be edges or vertices: an op that fits that mode goes on with it
		const carried = !!held && (held.mode === mode || (topMode === undefined && OPS_OF[held.mode].includes(op.op)));
		if (carried) mode = /** @type {NonNullable<Carry>} */ (held).mode;
		if (!carried && !sel && !cutsAlong(op))
			{ const f = fail('ops[' + i + ']: no selection to go on with — the previous op (' + ops[i - 1].op + ') leaves none selected; give this op a select'); if (f) return f; continue; }
		if (me) {
			const why = inMode(mode);
			if (why) { const f = fail('ops[' + i + '] ' + why, true); if (f) return f; continue; }
		}
		const got = carried
			? carriedSelection(fe, live, /** @type {NonNullable<Carry>} */ (held))
			: sel
				? resolveSelection(fe, live, mode, sel, slots, loops)
				: resolveSelection(fe, live, 'faces', parseSelectWords({ all: true }), slots);
		if ('error' in got) { const f = fail('ops[' + i + '].' + got.error); if (f) return f; continue; }
		const { tris, topo, picked, outOfRange } = got;
		if (outOfRange.length) { const f = fail('ops[' + i + ']: ' + mode + ' ' + outOfRange.slice(0, 5).join(', ') + ' do not exist (preview with ops: [])'); if (f) return f; continue; }
		if (!picked.length) { const f = fail('ops[' + i + ']: the selection picks no ' + mode); if (f) return f; continue; }
		if (op.op === 'loop_cut' && op.through !== undefined && op.through >= topo.edges.length) { const f = fail('ops[' + i + '] loop_cut: edge ' + op.through + ' does not exist (the mesh has ' + topo.edges.length + ')'); if (f) return f; continue; }
		// the person sees what is about to change, then the change
		if (me) {
			light(mode, picked);
			await beat();
		}
		const res = foldedOp(uuid, live, () => runOp(fe, uuid, live, mode, op, picked, tris, topo));
		if (typeof res === 'string') { const f = fail('ops[' + i + '] ' + res); if (f) return f; continue; }
		carry = res?.kept ? { mode: 'faces', tris: res.kept } : res?.keptKeys ? { mode: mode === 'faces' ? 'edges' : mode, keys: res.keptKeys } : null;
		// ...and what the op left selected stays lit, in its mode (a loop cut's new band, an extruded cap)
		if (me) {
			if (carry) {
				const why = inMode(carry.mode);
				if (!why) light(carry.mode, carriedSelection(fe, objectOf(uuid) ?? live, carry).picked);
			} else light(mode, []);
		}
		if (res?.loops) loops = res.loops;
		if (framing) keepFrame(frames, labels, geometryFrame(objectOf(uuid)?.geometry), op.op + (res?.soft ? ' (soft)' : ''));
		done.push({
			op: op.op,
			[mode]: picked.length,
			...(carried ? { on: 'previous' } : {}),
			...(res?.pivot ? { pivot: res.pivot, ...(mode === 'vertices' ? {} : { vertices: res.vertices }), ...(res.soft !== undefined ? { soft: res.soft } : {}) } : {}),
			...(res?.loops ? { newLoops: res.loops.length } : {}),
			...(res?.note ? { note: res.note } : {}),
			...(res?.created ? { created: res.created } : {}),
			.../** @type {any} */ ('note' in got && got.note ? { selectNote: got.note } : {})
		});
	}
	const now = objectOf(uuid) ?? object;
	closeBatches();
	if (shade !== null) setShading(fe, now, shade);
	// the mesh already IS the end shape everywhere; this tab now shows it getting there
	const play = tooBig ? { error: tooBig } : playing ? startEditPlay(now, /** @type {any[]} */ (frames.filter(Boolean)), playing, labels) : null;
	const after = fe.facePartitionOf(now.geometry);
	const changed = changedBlock({
		objects: [{ uuid, name: now.name }, ...done.filter((d) => d.created).map((d) => d.created)],
		counts: { before: before.counts, after: { faces: after.partition.length, vertices: new Set(after.tris.flatMap((/** @type {any[]} */ t) => t.map((c) => vertexKey(c)))).size, triangles: after.tris.length } },
		bounds: { before: before.bounds, after: worldBoundsOf(now) }
	});
	const partRows = partsOfSummary(now, after.tris, after.partition, null);
	// 110-defects (10): a round primitive draws faceted after an edit unless its shading is smooth: say how to round it
	const faceted = shade === null && now.userData?.shading !== 'smooth' && ROUND_TYPES.includes(now.userData?.geometryParams?.gtype);
	const playAnswer = play ? { play: 'error' in play ? { state: 'none', note: play.error } : { ...play, ...(opts?.person || opts?.personTab ? {} : { where: 'this tab (the agent page); the person and peers get the end shape' }) } } : {};
	return {
		updated: [{ uuid, ok: true, ops: done, triangles: after.tris.length, trianglesBefore, faces: after.partition.length, ...(subdivOf(now) ? { subdivision: subdivOf(now) } : {}), ...(modifiersOf(now) ? { modifiers: modifiersOf(now) } : {}), ...partRows }],
		changed,
		...(replacedBefore ? { replaced: replacedBefore + '. That was the edit before this one; this call worked on the mesh as it is now.' } : {}),
		...playAnswer,
		...(faceted ? { note: 'it draws with flat facets now; ops [{op: "shading", smooth: true}] rounds it again' } : {}),
		...(skipped.length ? { skipped, warning: skipped.length + ' op(s) failed and were taken back alone (onError "skip"): ' + skipped.map((k) => k.op).join(', ') + '; the other ops stay' } : {}),
		...(summaryAfter ? { summary: await meshSummaryTool(now, uuid) } : {}),
		...(await sessionAnswer())
	};
}

/**
 * 110-named-parts: run one op with the mesh's part bits folded into the slot tag every operator carries (the
 * commit takes them out again), so faces made from a part's faces join it, as they join its slot.
 * @param {string} uuid @param {any} object @param {() => any} run @returns {any}
 */
function foldedOp(uuid, object, run) {
	const folded = beginPartFold(object);
	try {
		return run();
	} finally {
		if (folded) endPartFold(uuid);
	}
}

/**
 * 110-defects (10): smooth or flat shading on a mesh, as Edit Mesh's Smooth shading button does it (faceEdit
 * setShadingSmooth): userData.shading (kept through every geometry swap, saved), the normals, one peer message.
 * @param {any} fe the faceEdit module @param {any} object @param {boolean} smooth
 */
function setShading(fe, object, smooth) {
	object.userData.shading = smooth ? 'smooth' : 'flat';
	object.geometry.computeVertexNormals();
	if (smooth) fe.smoothWeldedNormals(object.geometry);
	object.geometry.attributes.normal.needsUpdate = true;
	/** @type {any} */
	const peer = get(peers);
	if (peer) peer.send({ type: 'objectParameters', parameter: 'shading', uuid: object.uuid, shading: object.userData.shading });
	pokeScene();
}

/**
 * 110-named-parts: what a mesh summary says about its parts (and, S-size, its slots' names): `parts` = name, faces,
 * triangles, area (m2) and bounds (local); `partsLost` = names an edit that does not carry parts took away.
 * @param {any} object @param {any[]} tris @param {number[][]} partition @param {any[] | null} materials the slot list (null = leave out)
 */
function partsOfSummary(object, tris, partition, materials) {
	const parts = readParts(object.geometry);
	const lost = lostPartsOf(object.geometry);
	const names = materials && materials.length > 1 ? materials.map((m, i) => m?.name || 'slot ' + i) : null;
	return {
		...(parts ? { parts: partsSummary(parts, tris, partition) } : {}),
		...(lost.length ? { partsLost: lost, partsNote: 'an edit that does not carry parts changed this mesh: name them again (edit_mesh {name, select})' } : {}),
		...(names ? { slotNames: names } : {})
	};
}

/**
 * 110-named-parts: edit_mesh {name, select [, how]} saves the faces a select picks as a part (replace, or add /
 * remove them), {forget}, {name, rename}, {parts: "suggest"} (the app's own guess; nothing saved). One undo step.
 * @param {any} fe @param {string} uuid @param {any} object @param {any} args @param {(mode: MeshMode) => any} topSel @param {number} slots
 */
function partsCall(fe, uuid, object, args, topSel, slots) {
	const geometry = object.geometry;
	const { tris, partition } = fe.facePartitionOf(geometry);
	const parts = readParts(geometry);
	if (args.parts !== undefined) {
		if (args.parts !== 'suggest') return { error: 'parts: "suggest" (the app\'s own guess at this mesh\'s parts; nothing is saved)' };
		const s = suggestParts(meshTopo(tris, partition, slots), tris);
		return {
			object: uuid,
			by: s.by,
			suggested: s.parts.slice(0, 20).map((p) => ({ name: p.name, faceCount: p.faces.length, faces: p.faces.slice(0, 100), triangles: p.triangles, area: p.area, bounds: p.bounds })),
			note: 'nothing saved: save one with edit_mesh {name, select: {indices: <its faces>}} (rename it as you like)'
		};
	}
	/** @type {any} */
	let next;
	if (args.forget !== undefined) next = withoutPart(/** @type {any} */ (parts), String(args.forget));
	else if (args.rename !== undefined) next = renamedPart(/** @type {any} */ (parts), String(args.name), args.rename);
	else {
		if (args.select === undefined) return { error: 'name: give select too (the faces to save under that name), or rename / forget' };
		if (args.select?.mode !== undefined && args.select.mode !== 'faces') return { error: 'name: a part is a set of faces; select them in mode "faces" (its vertices and edges are those of its faces)' };
		const how = args.how ?? 'replace';
		if (!['replace', 'add', 'remove'].includes(how)) return { error: 'how: "replace" (the default), "add" or "remove"' };
		const top = topSel('faces');
		if (top && 'error' in top) return { error: top.error };
		const got = resolveSelection(fe, object, 'faces', top, slots, []);
		if ('error' in got) return { error: got.error };
		if (got.outOfRange.length) return { error: 'select: faces ' + got.outOfRange.slice(0, 5).join(', ') + ' do not exist (the mesh has ' + partition.length + ')' };
		if (!got.picked.length) return { error: 'select: picks no faces, nothing saved' };
		next = withPart(parts, tris.length, args.name, got.picked.flatMap((/** @type {any} */ f) => f.tris), how);
	}
	if ('error' in next) return next;
	const counts = { faces: partition.length, triangles: tris.length };
	const bounds = worldBoundsOf(object);
	if (!fe.commitParts(uuid, next)) return { error: 'the change could not be committed (the mesh is too large to sync)' };
	const now = objectOf(uuid) ?? object;
	const at = fe.facePartitionOf(now.geometry);
	return {
		object: uuid,
		ok: true,
		...partsOfSummary(now, at.tris, at.partition, null),
		changed: changedBlock({ objects: [{ uuid, name: now.name }], counts: { before: counts, after: counts }, bounds: { before: bounds, after: worldBoundsOf(now) } }),
		note: args.forget !== undefined ? 'forgot "' + args.forget + '"' : args.rename !== undefined ? 'renamed' : 'saved: use it as select {part: "' + String(args.name).trim() + '"} in any select'
	};
}

/**
 * 110-mesh-words: the mesh the person has open in Edit Mesh and THEIR OWN pick, as data (ui_state's `editing`): the
 * object's uuid, the element mode, the armed face tool, and the pick the way edit_mesh answers one (count, summary, 20
 * rows, bounds, area or length, the loops it holds). The numbers are edit_mesh's own (the partition's faces, the real
 * edges, the welded vertices), so a pick read here can be named in the next edit_mesh call. Null when none is open.
 */
export async function meshEditingView() {
	// the session stores through faceEdit's own re-exports (already this module's lazy import): no new import edge
	const fe = await import('$lib/faceEdit');
	const p = personPick(fe);
	if (!p) return null;
	const { object, mode, topo, picked } = p;
	object.updateWorldMatrix(true, false);
	const v = new THREE.Vector3();
	return {
		object: p.uuid,
		mode,
		...(mode === 'faces' ? { tool: String(get(fe.faceEditOp)) } : {}),
		picked: describePick(topo, mode, picked, { toWorld: (q) => v.set(q[0], q[1], q[2]).applyMatrix4(object.matrixWorld).toArray() }),
		counts: { faces: topo.faces.length, edges: topo.edges.length, vertices: topo.vertices.length }
	};
}

// ui_state reads it through the registry (uiStateTool.js is a lazy module that imports nothing of this one)
uiStateViews.editing = meshEditingView;

/**
 * 107: an edit that stopped part-way. The ops that ran are taken back (one call is all or nothing); only when the
 * history could not be rewound are they kept, and then the answer lists them.
 * @param {string} uuid @param {any[]} done @param {string} error @param {boolean} rolledBack
 */
function failed(uuid, done, error, rolledBack) {
	if (!done.length) return { error };
	if (rolledBack) return { error, rolledBack: true, note: 'nothing changed: the ' + done.length + ' op(s) before it were taken back (' + done.map((d) => d.op).join(', ') + ')' };
	return { updated: [{ uuid, ok: false, ops: done, errors: [error] }], warning: 'stopped at: ' + error + '. These ops could not be taken back and were KEPT: ' + done.map((d) => d.op).join(', ') + ' (undo_last takes them back).', kept: done.map((d) => d.op) };
}

// ---- 107b-small (S1): align / distribute, boolean, convert to mesh --------------------------------------------
// The Inspector's Arrange rows and the object menu's Mesh ▸ Boolean / Convert to mesh, through their own functions
// (align.js, meshBoolean.js, objectActions.convertToMesh): the same `move` / `meshgeo` / `object` + delete messages a
// hand edit sends and ONE undo step (inside the call's batch). Objects another person holds are left out and named.

/** the objects of `uuids` that exist and are not held by someone else, and the rest in words
 * @param {any} list @returns {{ok: string[], skipped: {uuid: string, why: string}[], missing: string[]}} */
function editableOf(list) {
	const ids = [...new Set((Array.isArray(list) ? list : []).map(String))];
	/** @type {string[]} */
	const ok = [];
	/** @type {{uuid: string, why: string}[]} */
	const skipped = [];
	/** @type {string[]} */
	const missing = [];
	for (const uuid of ids) {
		const o = objectOf(uuid);
		if (!o) missing.push(uuid);
		else {
			const why = lockSkip(uuid, o);
			if (why) skipped.push({ uuid, why });
			else ok.push(uuid);
		}
	}
	return { ok, skipped, missing };
}


/** the union world box of some objects, rounded to the millimetre (null for none) @param {string[]} uuids */
function boundsOf(uuids) {
	const box = new THREE.Box3();
	for (const uuid of uuids) {
		const o = objectOf(uuid);
		if (o) box.union(new THREE.Box3().setFromObject(o));
	}
	return box.isEmpty() ? null : { min: box.min.toArray().map(r3), max: box.max.toArray().map(r3) };
}

/** @param {any} v */
const point2 = (v) => Array.isArray(v) && (v.length === 2 || v.length === 3) && v.every((n) => typeof n === 'number' && Number.isFinite(n) && Math.abs(n) <= 100000);

/**
 * 110-arrange: `along` (a uuid, or {from, to}) as a line on the ground, and the side to stand on.
 * @param {any} args @param {any} al align.js
 * @returns {{line: any, side: number | 'auto', ref: string | null} | {error: string}}
 */
function alongOf(args, al) {
	const along = args.along;
	let line = null;
	let ref = null;
	if (typeof along === 'string') {
		const o = objectOf(along);
		if (!o) return { error: 'along: no object with that uuid (list_scene lists them)' };
		line = al.lineOfObject(o);
		if (!line) return { error: 'along: that object has no length on the ground (it stands straight up, or is empty)' };
		ref = along;
	} else if (along && typeof along === 'object' && point2(along.from) && point2(along.to)) {
		line = al.lineOfPoints(along.from, along.to);
		if (!line) return { error: 'along: from and to are the same point' };
	} else return { error: 'along: an object\'s uuid (a wall), or {"from": [x, z], "to": [x, z]} in world metres' };
	const side = args.side;
	if (side === undefined) return { line, side: 'auto', ref };
	if (side === 'front') return { line, side: 1, ref };
	if (side === 'back') return { line, side: -1, ref };
	if (side === 'on') return { line, side: 0, ref };
	if (point2(side)) {
		const p = side.length === 3 ? [side[0], side[2]] : side;
		return { line, side: al.sideOf(line, p) || 1, ref };
	}
	return { error: 'side: "front", "back", "on" (centred on the line), or toward a point [x, z]' };
}

/** @param {any} args */
async function alignObjectsTool(args) {
	const al = await import('$lib/align.js');
	const drop = args.drop === true;
	if (args.drop !== undefined && typeof args.drop !== 'boolean') return { error: 'drop: true rests each object on the surface below it (or the ground)' };
	// 110-arrange: along a wall or a line, on a side of it, spaced
	if (args.along !== undefined) {
		const mixed = ['axis', 'edge', 'to', 'distribute'].filter((k) => args[k] !== undefined);
		if (mixed.length) return { error: mixed.join(', ') + ': not with along (along lines them up on the line itself)' };
		const gap = args.gap ?? 0.02;
		if (typeof gap !== 'number' || !Number.isFinite(gap) || gap < 0 || gap > 100) return { error: 'gap: metres between the line\'s face and each object (default 0.02)' };
		const spread = args.spread ?? 'even';
		if (spread !== 'even' && spread !== 'keep' && !(typeof spread === 'number' && Number.isFinite(spread) && spread >= 0 && spread <= 1000))
			return { error: 'spread: "even" (the whole length, an equal share each), "keep" (where each stands now) or metres from centre to centre' };
		const at = alongOf(args, al);
		if ('error' in at) return { error: at.error };
		const ids = (Array.isArray(args.objects) ? args.objects : []).map(String).filter((/** @type {string} */ u) => u !== at.ref);
		const { ok, skipped, missing } = editableOf(ids);
		if (missing.length) return { error: 'objects: no object with uuid ' + missing.slice(0, 3).join(', ') };
		if (!ok.length) return { error: 'objects: one or more uuids to line up (not the line object itself)' + (skipped.length ? ' that nobody else is holding' : ''), ...(skipped.length ? { skipped } : {}) };
		const before = boundsOf(ok);
		const r = al.alongSelection({ line: at.line, side: at.side, gap, spread, drop, uuids: ok });
		const order = r.uuids.map((u, i) => ({ u, t: r.ts[i] })).sort((p, q) => p.t - q.t);
		const steps = order.slice(1).map((o, i) => r3(o.t - order[i].t));
		const { c, d, half } = at.line;
		return {
			moved: r.moved,
			line: { from: [r3(c[0] - d[0] * half), r3(c[1] - d[1] * half)], to: [r3(c[0] + d[0] * half), r3(c[1] + d[1] * half)], length: r3(half * 2) },
			side: r.side === 1 ? 'front' : r.side === -1 ? 'back' : 'on',
			// the row as numbers: the same distance out from the line for each, and the steps between neighbours
			row: { out: [...new Set(r.us.map(r3))], steps, order: order.map((o) => o.u) },
			objects: r.uuids.map(where),
			changed: { objects: r.moved, bounds: { before, after: boundsOf(ok) } },
			...(r.moved ? {} : { note: 'already in place: nothing moved' }),
			...(skipped.length ? { skipped } : {})
		};
	}
	const axis = String(args.axis ?? '').toLowerCase();
	// drop alone: rest each one on what is below it
	if (args.axis === undefined && drop) {
		if (['edge', 'to', 'distribute', 'side', 'gap', 'spread'].some((k) => args[k] !== undefined)) return { error: 'drop alone takes objects only (side, gap, spread go with along; edge, to, distribute with axis)' };
		const { ok, skipped, missing } = editableOf(args.objects);
		if (missing.length) return { error: 'objects: no object with uuid ' + missing.slice(0, 3).join(', ') };
		if (!ok.length) return { error: 'objects: one or more uuids' };
		const before = boundsOf(ok);
		const moved = al.dropSelection({ uuids: ok });
		return { moved, objects: ok.map(where), changed: { objects: moved, bounds: { before, after: boundsOf(ok) } }, ...(moved ? {} : { note: 'already resting: nothing moved' }), ...(skipped.length ? { skipped } : {}) };
	}
	if (!['x', 'y', 'z'].includes(axis)) return { error: 'axis: x, y or z (world: x right, y up, z towards the front) — or along: a wall\'s uuid / {from, to} for a line at any angle' };
	const sideOnly = ['side', 'gap', 'spread'].filter((k) => args[k] !== undefined);
	if (sideOnly.length) return { error: sideOnly.join(', ') + ': with along only' };
	const distribute = args.distribute;
	if (distribute !== undefined && distribute !== 'centers' && distribute !== 'gaps') return { error: 'distribute: "centers" or "gaps"' };
	const edge = args.edge ?? 'center';
	if (!['min', 'center', 'max'].includes(edge)) return { error: 'edge: min, center or max' };
	if (distribute !== undefined && args.to !== undefined) return { error: 'to: only with align (distribute keeps the two outermost where they are)' };
	const to = args.to === undefined ? null : String(args.to);
	const { ok, skipped, missing } = editableOf(to ? [...(args.objects ?? []).filter((/** @type {any} */ u) => String(u) !== to)] : args.objects);
	if (missing.length) return { error: 'objects: no object with uuid ' + missing.slice(0, 3).join(', ') };
	// the object lined up WITH stays where it is (alignSelection's "to active": the last of the list)
	if (to && !objectOf(to)) return { error: 'to: no object with that uuid' };
	const uuids = to ? [...ok, to] : ok;
	const need = distribute ? 3 : 2;
	if (uuids.length < need) return { error: (distribute ? 'distribute needs three or more objects' : 'align needs two or more objects (or one and to)') + (skipped.length ? ' that nobody else is holding' : ''), ...(skipped.length ? { skipped } : {}) };
	const before = boundsOf(uuids);
	const moved = distribute
		? al.distributeSelection(/** @type {any} */ (axis), distribute, { uuids, drop })
		: al.alignSelection(/** @type {any} */ (axis), edge, { uuids, drop, ...(to ? { to: 'active' } : {}) });
	// fw-mcp-enhance M4: "axis x" read as "a row along x" by an agent; the answer says which it did, and names a
	// field it did not know instead of dropping it in silence
	const unknown = Object.keys(args).filter((k) => !ALIGN_FIELDS.includes(k));
	return {
		moved,
		say: distribute
			? 'spread along ' + axis + ' (even ' + distribute + '); the two outermost stayed'
			: 'all given the same ' + axis + ' (their ' + edge + '): they now share one ' + axis + ' value, they are NOT spread out along ' + axis + ' (that is distribute, or along)',
		...(unknown.length ? { ignored: unknown, ignoredNote: 'not fields of align: ' + unknown.map((k) => k + (ALIGN_HINTS[k] ? ' (' + ALIGN_HINTS[k] + ')' : '')).join(', ') } : {}),
		...(moved ? { objects: uuids.map(where) } : { note: 'already in place: nothing moved' }),
		changed: { objects: moved, bounds: { before, after: boundsOf(uuids) } },
		...(skipped.length ? { skipped } : {})
	};
}

/** M4: every field align_objects reads (and the three any edit takes) */
const ALIGN_FIELDS = ['objects', 'axis', 'edge', 'to', 'distribute', 'drop', 'along', 'side', 'gap', 'spread', 'verbose', 'confirmId', 'wait'];
/** @type {Record<string, string>} */
const ALIGN_HINTS = { ground: 'drop: true rests each on what is below it', space: 'distribute: "centers" or "gaps" spreads three or more', spacing: 'distribute: "centers" or "gaps"', match: 'to: the uuid to line up with' };

/** where an object stands now (rounded) @param {string} uuid */
function where(uuid) {
	const o = objectOf(uuid);
	return { uuid, name: o?.name ?? '', position: o ? o.position.toArray().map((/** @type {number} */ n) => Math.round(n * 1000) / 1000) : null };
}

/** @param {any} args */
async function booleanObjectsTool(args) {
	const op = args.op ?? 'subtract';
	if (!['union', 'subtract', 'intersect'].includes(op)) return { error: 'op: union, subtract or intersect' };
	const target = String(args.object ?? '');
	const cutter = String(args.cutter ?? '');
	if (!objectOf(target)) return { error: 'object: no object with that uuid' };
	if (!objectOf(cutter)) return { error: 'cutter: no object with that uuid' };
	// 110-defects (2): two flat vector shapes are combined as a Shape op (fill and stroke kept, still a vector shape);
	// a mesh boolean on one gave open edges, lost its colours and left it typed Vector
	const vecT = isVectorObject(objectOf(target));
	const vecC = isVectorObject(objectOf(cutter));
	if (vecT || vecC) return await vectorBoolean(target, cutter, op, vecT && vecC, !!args.keepCutter);
	// fw-mesh-tools T7 (owner, 5 Dec): Edit Mesh open on either object = press Done first (the session's edits are KEPT,
	// as one undo step) instead of a refusal that costs a call; refused while the person drags or plays
	const done = await doneBeforeBoolean([target, cutter]);
	if (typeof done === 'string') return { error: done, refused: true };
	const { booleanObjectsResult } = await import('$lib/meshBoolean.js');
	const r = await booleanObjectsResult(target, cutter, op, { keepCutter: !!args.keepCutter });
	if (!r.ok) return { error: r.error, ...(done ? { note: done.note } : {}) };
	const notes = [done?.note, r.addedSlots ? `cut faces wear the cutter's material: ${r.addedSlots} material slot${r.addedSlots === 1 ? '' : 's'} added (${r.slots} in all)` : null, r.openEdges ? 'not closed: ' + r.openEdges + ' open edges (edit_mesh {summary: true} says where; merge then fill can close small gaps)' : null].filter(Boolean);
	return {
		updated: [{ uuid: target, ok: true, op, triangles: r.triangles, closed: !r.openEdges, ...(r.openEdges ? { openEdges: r.openEdges } : {}) }],
		...(args.keepCutter ? {} : { deleted: [cutter] }),
		// Q9: cutter faces wear the cutter's material; said only when that added a slot to the target (one of the notes above)
		...(notes.length ? { note: notes.join('; ') } : {}),
		// fw-mesh-kernel K14: what the input guards did (inside out, mirrored, overlapping pieces), the toast's words
		...(r.warnings?.length ? { warnings: r.warnings } : {})
	};
}

/**
 * fw-mesh-tools T7: Done on an Edit Mesh session open on one of `uuids` (as the toolbox's Done: the session's edits stay,
 * sealed into one undo step), so a boolean can run; a sentence when it cannot be pressed now; null when none is open.
 * @param {string[]} uuids @returns {Promise<{note: string} | string | null>}
 */
async function doneBeforeBoolean(uuids) {
	const fe = await import('$lib/faceEdit');
	const me = await import('$lib/meshEdit');
	const open = get(fe.faceEditObject) ?? get(me.editingObject);
	if (!open || !uuids.includes(String(open))) return null;
	if (get(isLocked) === true) return 'Edit Mesh is open on ' + nameOfObject(String(open)) + ' and the person is playing: nothing changed. Ask them to press Esc, then call again';
	if (/** @type {any} */ (get(TControls))?.dragging) return 'the person is dragging in Edit Mesh on ' + nameOfObject(String(open)) + ': call again in a moment. Nothing changed';
	await closeSession(fe, me);
	return { note: 'Edit Mesh was open on ' + nameOfObject(String(open)) + ': pressed Done first (its edits are kept, one undo step)' };
}

/** 110-defects (2): boolean_objects on vector shapes @param {string} target @param {string} cutter @param {string} op @param {boolean} both @param {boolean} keepCutter */
async function vectorBoolean(target, cutter, op, both, keepCutter) {
	if (!both)
		return {
			error:
				'a vector shape is flat: it combines with another vector shape only (union, subtract, intersect, as Shape ops in the object menu). To cut a mesh with an outline, make the outline a solid with extrude_shape'
		};
	if (target === cutter) return { error: 'cutter: a different shape from object' };
	if (keepCutter) return { error: 'keepCutter: a vector boolean merges the cutter in; duplicate it first to keep a copy' };
	if (lockSkip(target, objectOf(target)) || lockSkip(cutter, objectOf(cutter))) return { error: 'one of those shapes is locked by another peer' };
	const ops = await import('$lib/vector/vectorOps.js');
	if (!ops.affineInto(objectOf(target), objectOf(cutter))) return { error: 'cutter: not in the same plane as object (vector shapes combine when they lie in one plane)' };
	const uuid = ops.combineShapes(op, [target, cutter]);
	if (!uuid) return { error: op === 'intersect' ? 'nothing left: the two shapes do not overlap' : 'that combination could not be computed (nothing left, or an outline the boolean cannot read)' };
	const after = objectOf(uuid);
	return { updated: [{ uuid, ok: true, op, geometry: shapeOf(after) }], deleted: [cutter], note: 'combined as vector shapes (a Shape op): still a vector shape with its fill and stroke' };
}

/** @param {any} args */
async function convertToMeshTool(args) {
	const { ok, skipped, missing } = editableOf(args.objects);
	if (missing.length) return { error: 'objects: no object with uuid ' + missing.slice(0, 3).join(', ') };
	if (skipped.length) return { error: 'someone else is holding ' + skipped.map((s) => s.uuid).join(', ') + ': nothing was converted', skipped };
	if (!ok.length) return { error: 'objects: one group, or two or more objects' };
	const { convertToMesh } = await import('$lib/objectActions');
	/** @type {string | null} */
	let refused = null;
	/** @type {any} */
	let made = null;
	// fw-mcp-enhance M4: the result is named (name), else it keeps the first object's name, never "Merged mesh"
	const first = objectOf(ok[0]);
	const name = typeof args.name === 'string' && args.name.trim() ? args.name.trim().slice(0, 80) : ok.length > 1 && first?.name ? String(first.name) : undefined;
	const uuid = await convertToMesh(ok, { select: false, ...(name ? { name } : {}), refuse: (why) => (refused = why), report: (r) => (made = r) });
	if (!uuid || !made) return { error: refused ?? 'nothing was converted' };
	return { created: [{ uuid, name: made.name, meshes: made.merged, ...(made.slots > 1 ? { materials: made.slots } : {}) }], deleted: ok };
}

/**
 * 110-arrange: `duplicate {array}` = a LIVE array on the object, the Inspector's Array section: drawn copies whose
 * count, spacing and shape stay editable (update_objects {array} / {makeReal: true} edit it and turn it into objects).
 * `shape` is taken for `mode`; null removes the array. One undo step; the ordinary objectParameters message.
 * @param {any} source @param {any} args
 */
async function liveArrayTool(source, args) {
	const extra = ['count', 'offset', 'mirror', 'parentUuid', 'name'].filter((k) => args[k] !== undefined);
	if (extra.length) return { error: extra.join(', ') + ': not with array (a live array keeps ONE object and draws the copies; count goes inside array)' };
	const arr = await import('$lib/arrayActions.js');
	const core = await import('$lib/arrayCore.js');
	const uuid = source.uuid;
	if (args.array === null) {
		const had = !!arr.arrayOf(uuid);
		arr.setArray(uuid, null);
		return { uuid, array: null, ...(had ? { changed: { objects: 1, array: 'removed' } } : { note: 'it had no array: nothing changed' }) };
	}
	const raw = args.array;
	if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { error: 'array: {mode: "line" | "grid" | "circle" | "path", count, ...} or null to remove' };
	const { shape, ...rest } = raw;
	const record = shape !== undefined && rest.mode === undefined ? { ...rest, mode: shape } : rest;
	if (record.mode !== undefined && !core.ARRAY_MODES.includes(record.mode)) return { error: 'array.mode: one of ' + core.ARRAY_MODES.join(', ') };
	if (record.mode === 'path' && !(typeof record.path === 'string' && objectOf(record.path))) return { error: 'array.path: the uuid of a Path (or any object text can follow) for mode path' };
	const before = arr.arrayOf(uuid);
	const set = arr.setArray(uuid, record);
	const now = arr.arrayOf(uuid);
	if (!now) return { error: 'this object cannot carry an array (a decal or splat has no mesh of its own to repeat)' };
	return {
		uuid,
		array: now,
		summary: core.arraySummary(now),
		...(set
			? { changed: { objects: 1, array: before ? core.arraySummary(before) + ' -> ' + core.arraySummary(now) : 'added', copiesDrawn: core.arrayTotal(now) - 1 } }
			: { note: 'already so: nothing changed' }),
		next: 'update_objects {uuid, array: {...}} changes it; {makeReal: true} turns the copies into objects'
	};
}

// ---- mcp-shapes: create_shapes, many shapes in one call -------------------------------------------

/**
 * What a create tool would refuse, checked BEFORE anything is made (a batch makes all or nothing up front).
 * @param {string} tool @param {any} args @returns {string | null}
 */
function shapeArgsError(tool, args) {
	const pose = shapePose(args, false);
	if ('error' in pose) return pose.error;
	if (args.color !== undefined && !colorOf(args.color)) return 'color: a hex colour like "#ff8800"';
	/** @type {any} */
	let made;
	const parent = parentTarget(args.parentUuid);
	if (parent && 'error' in parent) return parent.error;
	if (tool === 'create_mesh') {
		const lin = withLinearColors(args);
		if ('error' in lin) return lin.error;
		args = lin.args;
		const mats = meshMaterialSpecs(args.materials);
		const sub = 'error' in mats ? mats : subdividedArgs(args, mats.specs.length);
		made = 'error' in sub ? sub : meshFromData(/** @type {any} */ (sub).args, /** @type {any} */ (mats).specs.length);
	}
	else if (tool === 'create_tube') made = tubeRecordOf(args);
	else if (tool === 'create_lathe') made = latheParamsOf(args);
	else if (tool === 'extrude_shape') made = extrudeParamsOf(args);
	return made && 'error' in made ? made.error : null;
}

/** @param {any} args @param {CreateBase} createBase */
async function createShapesTool(args, createBase) {
	const checked = checkShapes(args?.shapes);
	if ('error' in checked) return { error: checked.error, ...(checked.errors.length > 1 ? { errors: checked.errors } : {}) };
	/** @type {string[]} */
	const errors = [];
	checked.entries.forEach((e, i) => {
		const why = shapeArgsError(e.tool, e.args);
		if (why) errors.push('shapes[' + i + '] (' + e.action + '): ' + why);
	});
	if (errors.length) return { error: 'nothing was made — ' + errors[0], errors };
	/** @type {any[]} */
	const created = [];
	for (let i = 0; i < checked.entries.length; i++) {
		const e = checked.entries[i];
		const r = await geometryTool(e.tool, e.args, createBase);
		const rows = Array.isArray(r?.created) ? r.created : [];
		if (r?.error) created.push({ index: i, action: e.action, error: r.error, ...(rows[0]?.uuid ? { uuid: rows[0].uuid } : {}) });
		else for (const row of rows) created.push({ index: i, action: e.action, ...row });
	}
	const uuids = created.filter((c) => c.uuid && !c.error).map((c) => c.uuid);
	if (!uuids.length) return { error: 'nothing was made: ' + (created[0]?.error ?? 'no shapes'), created };
	const failed = created.filter((c) => c.error).length;
	return { created, uuids, ...(failed ? { warning: failed + ' of ' + created.length + ' shapes failed — see errors' } : {}) };
}

// ---- G6b update_mesh ---------------------------------------------------------------------------------

/** the authored fields of a create_mesh / update_mesh call @param {any} a */
function pickMeshSource(a) {
	/** @type {any} */
	const out = { vertices: a.vertices, faces: a.faces };
	for (const k of ['uvs', 'colors', 'faceMaterials']) if (a[k] !== undefined) out[k] = a[k];
	return out;
}

/** a mesh made from data (G6): not a primitive, not terrain, not an import — a plain BufferGeometry mesh @param {any} o */
function isDataMesh(o) {
	return !!o?.isMesh && !o.userData?.geometryParams && !o.userData?.terrain && !o.userData?.packRef && o.geometry?.type === 'BufferGeometry' && !o.userData?.imported;
}

/**
 * 85b G6b: new data for a mesh create_mesh made, by uuid — mode replace (every vertex and face again) or patch
 * (vertices from `offset` replaced in the authored list; faces kept). Same checks and caps as create_mesh, normals
 * recomputed, the physics shape rebuilt, ONE meshgeo entry (one undo step), replicated.
 * @param {any} args
 */
async function updateMeshTool(args) {
	const lin = withLinearColors(args);
	if ('error' in lin) return { error: lin.error };
	args = lin.args;
	const uuid = String(args.uuid ?? args.object ?? '');
	const object = uuid && objectOf(uuid);
	if (!object) return { error: 'uuid: no object with that uuid' };
	if (!isDataMesh(object)) return { error: 'update_mesh changes meshes made with create_mesh; for a primitive use set_geometry, to model any mesh use edit_mesh' };
	const lock = lockSkip(uuid, object);
	if (lock) return { error: String(lock) };
	const mode = args.mode ?? (args.offset !== undefined ? 'patch' : 'replace');
	const known = meshSources.get(uuid);
	/** @type {any} */
	let next;
	if (mode === 'replace') {
		if (!Array.isArray(args.vertices) || !Array.isArray(args.faces)) return { error: 'replace: give vertices and faces (the whole mesh again)' };
		next = pickMeshSource(args);
	} else if (mode === 'patch') {
		if (!known) return { error: 'patch needs the vertex list this mesh was made from, which this tab no longer has (it was made in another tab, or before a reload): send mode "replace" with every vertex and face' };
		const offset = args.offset ?? 0;
		const verts = known.source.vertices;
		if (!Number.isInteger(offset) || offset < 0 || offset > verts.length) return { error: 'offset: the first vertex to replace, 0-' + verts.length };
		if (!Array.isArray(args.vertices) || !args.vertices.length) return { error: 'patch: vertices from offset on' };
		if (offset + args.vertices.length > verts.length) return { error: 'patch: vertices ' + offset + '-' + (offset + args.vertices.length - 1) + ' run past the mesh\'s ' + verts.length + ' (append with mode "replace")' };
		const v = verts.slice();
		args.vertices.forEach((/** @type {any} */ p, /** @type {number} */ i) => (v[offset + i] = p));
		next = { ...known.source, vertices: v };
		for (const k of ['uvs', 'colors']) {
			if (args[k] === undefined) continue;
			if (!known.source[k]) return { error: k + ': this mesh has no ' + k + ' to patch; send mode "replace"' };
			const list = known.source[k].slice();
			args[k].forEach((/** @type {any} */ p, /** @type {number} */ i) => (list[offset + i] = p));
			next[k] = list;
		}
	} else return { error: 'mode: replace or patch' };
	const slots = Array.isArray(object.material) ? object.material.length : 0;
	if (next.faceMaterials !== undefined && !slots) return { error: 'faceMaterials: this mesh has one material; make it again with materials to have several' };
	const levels = args.subdivide ?? (mode === 'patch' ? known?.levels ?? 0 : 0);
	const sub = subdividedArgs({ ...next, subdivide: levels }, slots);
	if ('error' in sub) return { error: sub.error };
	const data = meshFromData(sub.args, slots);
	if ('error' in data) return { error: data.error };
	const fe = await import('$lib/faceEdit');
	const tris = fe.readTriangles(object.geometry);
	const before = { positions: fe.trisToPositions(tris), groups: fe.trisToGroups(tris), uvs: fe.trisToUVs(tris), faces: readStoredFaces(object.geometry) };
	const after = { positions: data.positions, groups: slots > 1 ? data.groups : null, uvs: data.uvs, faces: data.partition, ...(data.colors ? { colors: data.colors } : {}) };
	if (!fe.commitMeshGeoTriple(uuid, before, after)) return { error: 'the mesh is too large to sync' };
	if (args.smooth !== undefined || sub.levels) object.userData.shading = args.smooth === false ? 'flat' : sub.levels || args.smooth ? 'smooth' : object.userData.shading;
	physicsShapeChanged(uuid);
	meshSources.set(uuid, { source: next, levels: sub.levels, slots });
	return { updated: [{ uuid, ok: true, mode, triangles: data.triangles, ...(sub.levels ? { subdivided: sub.levels } : {}) }] };
}

// ---- diorama2 duplicate -----------------------------------------------------------------------------

/** copies one duplicate call makes */
export const DUPLICATE_MAX = 50;
const AXES = /** @type {const} */ (['x', 'y', 'z']);
const FULL = Math.PI * 2 - 1e-6;

/**
 * Is this parametric primitive its own mirror image across its local `axis` plane (vertex for vertex, up to order)?
 * Then a mirror needs no new triangles and the copy keeps its editable params. Round shapes need an EVEN segment
 * count for the x / z mirror (an odd ring is not symmetric across both planes).
 * @param {any} geometry @param {number} a 0 x, 1 y, 2 z
 */
export function mirrorSymmetric(geometry, a) {
	const p = geometry?.parameters ?? {};
	const even = (/** @type {any} */ n) => Number.isInteger(n) && n % 2 === 0;
	switch (geometry?.type) {
		case 'BoxGeometry':
			return true;
		case 'SphereGeometry':
			if ((p.phiLength ?? Math.PI * 2) < FULL || (p.thetaLength ?? Math.PI) < Math.PI - 1e-6 || (p.thetaStart ?? 0) !== 0 || (p.phiStart ?? 0) !== 0) return false;
			return a === 1 || a === 2 || even(p.widthSegments);
		case 'CylinderGeometry':
		case 'ConeGeometry':
			if ((p.thetaLength ?? Math.PI * 2) < FULL || (p.thetaStart ?? 0) !== 0) return false;
			if (a === 1) return geometry.type === 'CylinderGeometry' && p.radiusTop === p.radiusBottom;
			return a === 0 || even(p.radialSegments);
		case 'CapsuleGeometry':
			return a === 1 || even(p.radialSegments);
		case 'TorusGeometry':
			if ((p.arc ?? Math.PI * 2) < FULL) return false;
			return a !== 0 || even(p.tubularSegments);
		default:
			return false;
	}
}

/**
 * The mirrored triangle soup of a geometry across its local `a` plane: the coordinate negated, each triangle's
 * corners reversed (b and c swap) so it still faces outward, uvs / colours / material slots carried with their
 * corner. Pure (THREE only). @param {any} fe faceEdit (readTriangles + trisTo*) @param {any} geometry @param {number} a
 */
export function mirroredSoup(fe, geometry, a) {
	const tris = fe.readTriangles(geometry);
	const flipped = tris.map((/** @type {any} */ t) => {
		const m = (/** @type {any} */ v) => {
			const c = v.clone();
			c.setComponent(a, -c.getComponent(a));
			return c;
		};
		/** @type {any} */
		const out = [m(t[0]), m(t[2]), m(t[1])];
		if (t.mi !== undefined) out.mi = t.mi;
		if (t.uv) out.uv = [t.uv[0], t.uv[2], t.uv[1]];
		return out;
	});
	/** @type {number[] | null} */
	let colors = null;
	const col = geometry.attributes.color;
	if (col) {
		const index = geometry.index;
		colors = [];
		const n = index ? index.count : geometry.attributes.position.count;
		for (let i = 0; i < n; i += 3)
			for (const o of [0, 2, 1]) {
				const j = index ? index.getX(i + o) : i + o;
				colors.push(col.getX(j), col.getY(j), col.getZ(j));
			}
	}
	return {
		before: { positions: fe.trisToPositions(tris), groups: fe.trisToGroups(tris), uvs: fe.trisToUVs(tris), faces: readStoredFaces(geometry) },
		after: { positions: fe.trisToPositions(flipped), groups: fe.trisToGroups(flipped), uvs: fe.trisToUVs(flipped), faces: readStoredFaces(geometry), ...(colors ? { colors } : {}) }
	};
}

/**
 * A node's local transform conjugated by the mirror across axis `a` (R·T·R): the coordinate negated, the rotation's
 * other two quaternion parts negated, the scale unchanged. Applied to every node of a copied tree, with the
 * remaining R baked into each mesh's triangles, the whole tree is the mirror image of the original with only
 * proper rotations and positive scales. @param {any} node @param {number} a
 */
export function mirrorLocalPose(node, a) {
	node.position.setComponent(a, -node.position.getComponent(a));
	const q = node.quaternion;
	q.set(a === 0 ? q.x : -q.x, a === 1 ? q.y : -q.y, a === 2 ? q.z : -q.z, q.w);
	node.rotation.setFromQuaternion(q);
}

/** a node's pose as history and the `move` message carry it @param {any} o */
const poseOf = (o) => ({ pos: o.position.toArray(), rot: [o.rotation.x, o.rotation.y, o.rotation.z], scale: o.scale.toArray() });

/**
 * duplicate {uuid, count?, offset?, mirror?, parentUuid?}: copies of an object (its children, materials, behaviour,
 * physics) through the editor's own Duplicate — no geometry is resent. count copies step by `offset` (the parent's
 * space, metres); mirror "x"|"y"|"z" makes each copy the mirror image across that plane through the PARENT's
 * origin (the group's centre line — a left arm becomes a right arm) with its triangles re-wound so it still faces
 * out. parentUuid nests the copies (they keep their place in the world). One undo step.
 * @param {any} args
 */
async function duplicateTool(args) {
	const uuid = String(args.uuid ?? args.object ?? '');
	const source = uuid && objectOf(uuid);
	if (!source) return { error: 'uuid: no object with that uuid (list_scene lists them)' };
	if (source.isLight || source.isCamera) return { error: 'duplicate copies shapes and models; for a light or a camera, create a new one' };
	// 110-arrange: a LIVE array instead of real copies (the Inspector's Array section)
	if (args.array !== undefined) return liveArrayTool(source, args);
	const count = args.count ?? 1;
	if (!Number.isInteger(count) || count < 1 || count > DUPLICATE_MAX) return { error: 'count: 1-' + DUPLICATE_MAX + ' copies (for hundreds over a surface, use scatter with source)' };
	const a = args.mirror === undefined ? -1 : AXES.indexOf(/** @type {any} */ (String(args.mirror).toLowerCase()));
	if (args.mirror !== undefined && a < 0) return { error: 'mirror: "x", "y" or "z" — the axis the mirror flips' };
	let offset = args.offset;
	if (offset !== undefined && !(Array.isArray(offset) && offset.length === 3 && offset.every((v) => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= 1000)))
		return { error: 'offset: [x, y, z] metres between copies, in the parent\'s space' };
	if (offset === undefined) {
		// a row to the side by default (the object's own width and a gap); a mirror copy stays on the mirror line
		const size = new THREE.Box3().setFromObject(source, true).getSize(new THREE.Vector3());
		offset = a >= 0 ? [0, 0, 0] : [r3(Math.max(size.x, 0.1) + 0.25), 0, 0];
	}
	const target = parentTarget(args.parentUuid);
	if (target && 'error' in target) return { error: target.error };
	const { duplicateObject } = await import('$lib/objectActions');
	const fe = a >= 0 ? await import('$lib/faceEdit') : null;
	const base = String(args.name || (source.name || source.type) + (a >= 0 ? ' mirror' : ' copy')).slice(0, 110);
	/** @type {any[]} */
	const created = [];
	/** @type {string[]} */
	const warnings = [];
	let flipped = 0;
	let kept = 0;
	for (let i = 1; i <= count; i++) {
		const clone = duplicateObject(source.uuid, { select: false, name: count > 1 ? base + ' ' + i : base, at: source.position.toArray() });
		if (!clone) return created.length ? { created, warning: 'stopped at copy ' + i + ': it could not be made' } : { error: 'the copy could not be made' };
		/** @type {Map<any, any>} */
		const before = new Map();
		clone.traverse((/** @type {any} */ n) => before.set(n, poseOf(n)));
		if (a >= 0 && fe) {
			clone.traverse((/** @type {any} */ n) => mirrorLocalPose(n, a));
			/** @type {any[]} */
			const meshes = [];
			clone.traverse((/** @type {any} */ n) => n.isMesh && n.geometry?.attributes?.position && meshes.push(n));
			for (const m of meshes) {
				if (!m.isSkinnedMesh && !m.isInstancedMesh && !m.userData?.vertexEdited && !m.userData?.faceEdited && mirrorSymmetric(m.geometry, a)) {
					kept++;
					continue;
				}
				// the copy shares its source's geometry (Object3D.clone): give it its own before the swap
				m.geometry = m.geometry.clone();
				const soup = m.isSkinnedMesh || m.isInstancedMesh ? null : mirroredSoup(fe, m.geometry, a);
				if (soup && fe.commitMeshGeoTriple(m.uuid, soup.before, soup.after)) {
					physicsShapeChanged(m.uuid);
					flipped++;
					continue;
				}
				// too big to sync as triangles (or skinned): a negative scale is the same mirror — three re-winds it
				m.scale.setComponent(a, -m.scale.getComponent(a));
				warnings.push((m.name || 'a mesh') + ' is mirrored by a negative scale (too large to rewrite)');
			}
		}
		if (offset.some((/** @type {number} */ v) => v !== 0)) clone.position.add(new THREE.Vector3(offset[0] * i, offset[1] * i, offset[2] * i));
		pokeScene();
		for (const [n, was] of before) {
			const now = poseOf(n);
			if (JSON.stringify(now) === JSON.stringify(was)) continue;
			broadcast({ type: 'move', uuid: n.uuid, pos: now.pos, rot: now.rot, scale: now.scale });
			recordTransform({ uuid: n.uuid, before: was, after: now });
		}
		if (target && target.parent !== clone.parent) moveObjectToGroup(clone.uuid, target.parent.uuid, { anyParent: true });
		created.push({ uuid: clone.uuid, name: clone.name, position: clone.position.toArray().map(r3) });
	}
	return {
		created,
		source: source.uuid,
		...(a >= 0 ? { mirror: AXES[a], rewound: flipped, symmetric: kept } : {}),
		...(warnings.length ? { warnings: [...new Set(warnings)] } : {})
	};
}

// ---- the router ------------------------------------------------------------------------------------

/**
 * @param {string} name one of GEOMETRY_TOOL_NAMES
 * @param {any} args
 * @param {CreateBase} createBase create_objects' createOne (name, transform, parent, colour, physics)
 * @param {{person?: boolean, personTab?: boolean}} [opts] the call's options (110-mesh-session: edit_mesh {session} runs in the person's Edit Mesh only when person)
 * @returns {Promise<any>}
 */
export async function geometryTool(name, args, createBase, opts) {
	switch (name) {
		case 'set_geometry':
			return setGeometryTool(args);
		case 'create_lathe':
			if (args?.on !== undefined) return createLatheOnReference(createBase, args);
			return createLatheTool(createBase, args ?? {});
		case 'create_tube':
			return createTubeTool(args ?? {});
		case 'extrude_shape':
			return extrudeShapeTool(createBase, args ?? {});
		case 'edit_mesh':
			try {
				return await editMeshTool(args ?? {}, opts);
			} finally {
				// 110-live-edits: an op that THROWS must not leave the played call's batches open (every later edit held)
				/** @type {any} */ (openPlayBatches)?.();
			}
		case 'create_mesh':
			return createMeshTool(args ?? {});
		case 'create_shapes':
			return createShapesTool(args ?? {}, createBase);
		case 'update_mesh':
			return updateMeshTool(args ?? {});
		case 'duplicate':
			return duplicateTool(args ?? {});
		case 'align_objects':
			return alignObjectsTool(args ?? {});
		case 'boolean_objects':
			return booleanObjectsTool(args ?? {});
		case 'convert_to_mesh':
			return convertToMeshTool(args ?? {});
		default:
			return { error: 'unknown geometry tool ' + name };
	}
}

// ---- schemas (the shared registry: the assistant and every agent get these) -------------------------

const V3 = { type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3 };
const V2 = { type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 2 };
/** where a created shape goes — create_objects' fields */
/** diorama2: a vertex colour: [r, g, b] or a hex string */
const VCOLOR = { anyOf: [{ type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3 }, { type: 'string', description: '#rrggbb' }] };
const COLOR_SPACE = { type: 'string', enum: ['srgb', 'linear'], description: 'how [r, g, b] colors numbers are meant: "srgb" (default — like a colour picker, as material colours are) or "linear"; hex is always sRGB' };

const PLACE = {
	name: { type: 'string' },
	position: V3,
	rotation: { ...V3, description: 'Euler radians' },
	scale: V3,
	color: { type: 'string', description: 'hex #rrggbb' },
	parentUuid: {
		type: 'string',
		description: 'uuid of a group (or any object, not a light or camera) to nest under — position / rotation / scale AND the shape\'s own points are then LOCAL to it (no position = its origin), so the part moves and turns with it. A uuid that is not in the scene is an error and nothing is made'
	},
	physics: { type: 'string', enum: ['static', 'dynamic'], description: 'default static' },
	castShadow: { type: 'boolean', description: 'cast a shadow (on by default)' },
	receiveShadow: { type: 'boolean', description: 'shadows fall on it (on by default)' }
};
const SELECT = {
	type: 'object',
	description:
		'which part of the mesh, in its OWN (local) space; filters AND together. mode "faces" (default), "vertices" or "edges" (the real edges: a quad\'s diagonal is not one). indices = face / vertex / edge numbers from a preview (edit_mesh with ops: []; on a slot list each face says its slot); normal = a direction ([x,y,z] or a word: ' + DIRECTION_WORDS + ') within angle degrees (default 30; in edges mode: the edges of the faces facing that way); box = {min, max} (an edge: both ends inside); slot = the faces one material slot draws (index, id or name); part = the faces of a named part; all: true. Then the ' + SELECT_WORDS_HELP + '. They apply in this order: the filters, linked, loop / ring, border, grow, shrink, invert',
	properties: {
		mode: { type: 'string', enum: SELECT_MODES },
		indices: { type: 'array', items: { type: 'integer' } },
		normal: { description: '[x, y, z] or top | bottom | front | back | right | left (local +y -y +z -z +x -x)' },
		angle: { type: 'number', description: 'degrees, default 30' },
		box: { type: 'object', properties: { min: V3, max: V3 } },
		slot: { type: ['integer', 'string'], description: 'faces of this material slot (index, id or name)' },
		part: { type: 'string' },
		all: { type: 'boolean' }
	}
};

/** fw-mesh-tools T3: edit_mesh's select may be a list of selects (their union) */
// edit-mesh-hints: a word ("top") and a list of numbers pass the schema too, so the tool reads or refuses them itself
const SELECT_OR_LIST = { ...SELECT, type: ['object', 'array', 'string'], items: {} };

export const GEOMETRY_AI_TOOLS = [
	{
		type: 'function',
		function: {
			name: 'set_geometry',
			description:
				'Reshape existing objects in place (they keep uuid, transform, material and flows): change a primitive\'s params (the keys list_scene shows under geometry, e.g. {width, height, depth} for a Box (plus {radius, radiusSegments} to round its edges and corners: a rounded box, saved as two numbers), {radiusTop, radiusBottom, height, radialSegments} for a Cylinder, {segments, phiLength} for a Lathe, {depth, bevel} for an extrusion), or its TYPE (box → Cylinder) with params on top of the new type\'s defaults. A tube (create_tube) takes path, radius / radii, closed. A 3D text (create_text) takes its text fields as params (text, font, size, depth, bevel, align, maxWidth, anchor, color …). An object whose vertices were hand-edited refuses unless force: true (the rebuild replaces those edits). Up to ' +
				MAX_UPDATES +
				' objects per call, one undo step.',
			parameters: {
				type: 'object',
				properties: {
					updates: {
						type: 'array',
						maxItems: MAX_UPDATES,
						items: {
							type: 'object',
							properties: {
								uuid: { type: 'string' },
								type: { type: 'string', enum: TYPE_TARGETS, description: 'change the primitive type in place' },
								params: { type: 'object', description: 'param name → value; sizes from 0.001 m to 1 km (the same for every primitive), segment counts to their range' },
								path: { type: 'array', items: V3, description: 'tubes: a new path in the space the tube lives in (the scene, or its group)' },
								radius: { type: 'number', description: 'tubes: one radius for every point' },
								radii: { type: 'array', items: { type: 'number' }, description: 'tubes: one radius per point' },
								closed: { type: 'boolean', description: 'tubes: join the ends' },
								radialSegments: { type: 'integer', description: 'tubes: 3-32' },
								force: { type: 'boolean', description: 'rebuild even though the vertices were hand-edited' }
							},
							required: ['uuid']
						}
					}
				},
				required: ['updates']
			}
		}
	},
	{
		type: 'function',
		function: {
			name: 'create_lathe',
			description:
				'A lathed (turned) object, always ROUND — vase, bowl, bottle, column, lamp shade: revolve a 2D profile around the Y axis. profile = [[radius, height], …] from bottom to top (radius ≥ 0; start and end at radius 0 to close the bottom / top). Editable afterwards with set_geometry (segments, phiLength). Returns the uuid.',
			parameters: {
				type: 'object',
				properties: {
					profile: { type: 'array', items: V2, minItems: 2, maxItems: PROFILE_MAX_POINTS, description: '[[radius, height], …] in metres' },
					segments: { type: 'integer', description: 'around the axis, 3-128 (default 12; 32+ looks round)' },
					phiStart: { type: 'number', description: 'radians' },
					phiLength: { type: 'number', description: 'radians, default 2π (a full turn)' },
					on: { type: 'object', description: 'a SIDE VIEW reference: {reference, axis, size, snap} as screenshot {reference} answered it; profile is then PICTURE PIXELS along one side of the outline and axis the x pixel it turns about. It stands on the picture at its scale; no position or rotation. snap: true moves each point onto the nearest edge' },
					...PLACE
				},
				required: ['profile']
			}
		}
	},
	{
		type: 'function',
		function: {
			name: 'create_tube',
			description:
				'A ROUND tube through 3D points, from a radius and no profile — pipe, cable, handrail, tentacle (a profile of your own carried along a path is create_loft mode sweep). path = [[x, y, z], …] in SCENE space, or in the group\'s own space with parentUuid (the object is placed at the path\'s centre); radius for all points or radii per point (tapers). ring = a closed ring from a few numbers, no point list. Editable with set_geometry (path, radii, closed). Returns the uuid.',
			parameters: {
				type: 'object',
				properties: {
					path: { type: 'array', items: V3, minItems: 2, maxItems: TUBE_MAX_POINTS },
					ring: { type: 'object', description: 'no path: shape, size, at, axis, flatten. shape = ellipse | superellipse | roundedRect; size [w, h]; at = centre [x, y, z]; axis = its normal x | y | z (default z); flatten 0-0.9 = flat top; corner (roundedRect), power (superellipse)' },
					tubularSegments: { type: 'integer', description: 'samples along the path' },
					radius: { type: 'number', description: 'metres, default 0.05' },
					radii: { type: 'array', items: { type: 'number' }, description: 'one radius per path point' },
					closed: { type: 'boolean', description: 'a loop (3+ points)' },
					radialSegments: { type: 'integer', description: '3-32, default 8' },
					name: { type: 'string' },
					color: { type: 'string', description: 'hex #rrggbb' },
					parentUuid: { type: 'string', description: "uuid of a group to nest under — path points are then LOCAL to that group, so the tube moves and turns with it" },
					physics: { type: 'string', enum: ['static', 'dynamic'] },
					castShadow: PLACE.castShadow,
					receiveShadow: PLACE.receiveShadow
				}
			}
		}
	},
	{
		type: 'function',
		function: {
			name: 'extrude_shape',
			description:
				'A SOLID with thickness from a 2D outline — sign, letter, floor plan, gear, cookie (a flat 2D shape or an SVG is create_vector): points = [[x, y], …] (x right, y up), extruded along +Z by depth and centred on it, so it stands upright facing +Z (rotate [-1.5708, 0, 0] to lay it flat). holes = outlines cut through it (a window, the inside of an O). bevel rounds the edges. Editable with set_geometry (depth, bevel …). Returns the uuid.',
			parameters: {
				type: 'object',
				properties: {
					points: { type: 'array', items: V2, minItems: 3, maxItems: OUTLINE_MAX_POINTS },
					holes: { type: 'array', items: { type: 'array', items: V2 }, maxItems: OUTLINE_MAX_HOLES },
					depth: { type: 'number', description: 'metres, default 0.2' },
					bevel: {
						description: 'true, or {thickness, size, segments}',
						anyOf: [{ type: 'boolean' }, { type: 'object', properties: { thickness: { type: 'number' }, size: { type: 'number' }, segments: { type: 'integer' } } }]
					},
					curveSegments: { type: 'integer', description: '1-32' },
					on: { type: 'object', description: '{reference, size, snap} as screenshot {reference} answered it: points and holes are then that picture\'s PIXELS (x right, y down) and the slab lies on the picture, in its frame and scale; no position or rotation. snap: true moves each point onto the nearest edge' },
					...PLACE
				},
				required: ['points']
			}
		}
	},
	{
		type: 'function',
		function: {
			name: 'edit_mesh',
			description:
				'Model an existing mesh like Edit Mesh does: run ops on a selection of its faces, edges or vertices. Face ops: extrude {distance}, inset {distance m, or amount 0-1}, move {distance} along the normal, bevel {width, segments, profile}, subdivide (each quad into four, flat; repeat for more), subdivide_smooth {levels 1-3} (Catmull-Clark on the picked faces; select all for the whole mesh), bisect {point, normal, clear: below|above, fill} (cut the picked faces, or with no select all of them, with a plane in the object\'s local coordinates (as the preview reports them); clear removes the side behind the normal (below = inner) or in front (above = outer), fill closes the cut), delete, flip, duplicate {offset: [x, y, z], or distance along the normal} (a copy of the picked faces, set off by that; it stays selected), separate (the picked faces leave the mesh as a new object: created {uuid, name}), knife {points: [[x, y, z], ...], along: "x" | "y" | "z", or normal: [x, y, z]} (cuts new edges along a line of 2-20 object-local points, looked at along that direction: everything the line crosses from there is cut, the far side too; its own select or only_selected: true = those faces alone; nothing is removed), loop_cut {cuts 1-20, amount = where one cut sits 0-1} three ways: around: "x" | "y" | "z" = edge loops that go AROUND that axis of the object, through every picked quad whose edges run along it (no select = the whole mesh; "three loop cuts around the arm" = {op: "loop_cut", around: "x", cuts: 3} on an arm long in x), through: n = loops that cross edge number n and its ring, or neither = Edit Mesh\'s own Loop cut, which slices each quad of the loop through the picked quad across the way the loop runs (across = the other loop). The new band stays selected, and select {mode: "edges", newLoop: n} picks the n-th new loop (0 first, from the low end of the axis) for the next op, bridge {cuts 0-20, twist, invert} (two separate picked pieces joined by a tunnel), solidify {distance} (the picked surface gets a back that far in, - = out). Whole mesh, no select needed: symmetrize {axis x|y|z, keep + | -} (mirror one half onto the other), merge {distance} (vertices closer than that, default 0.001 m), recalc_normals (point every shell outward), triangulate, quads (pair triangles into quads), shading {smooth} (true = rounded, false = flat), repair {distance} (weld, drop slivers, fix normals; answers report: what changed + health), subdivision {levels 0-3, uv, apply} (the smooth surface drawn over this cage; 0 = off; apply: true makes it the mesh), modifier {type: mirror {axis, merge m, clip} | bevel {width, segments 1-6, from: angle (angle 30) | sharp (marked edges) | all} | solidify {distance = thickness, amount -1 in..1 out, even}; at: stack position (replace); remove; apply} (a live stack over the mesh, under the subdivision; apply makes it the mesh), derive_marks {from: angle {angle 30} = sharp edges | uv_islands = seams | sharp = crease the sharp}. Vertex ops: weld (to their centre), move {offset [x,y,z]}, shear {axis, along, amount, pivot} (also on faces: x += amount * (y - pivot.y) for axis x along y, in orientation), smooth {factor, iterations}, dissolve, bevel {width}, delete, connect (2 vertices), create_face (3-4 vertices). Edge ops (select mode "edges"): bevel {width in metres, segments 1-8, profile: 0 flat, about 0.3 round, - hollow} (the edge becomes a strip; edges sharing vertices bevel as ONE mitered run: "bevel the top edges" = select {mode: "edges", normal: "top"}; a cylinder\'s top rim = select {mode: "edges", border: "top"}), dissolve (remove an edge between two flat faces), slide {factor -1..1} (a loop along the edges either side), extrude {distance} (a border edge grows a strip), subdivide (a vertex at the middle), fill (close the hole the picked border edges ring), delete (the faces along them), crease {amount 0-1} (how tight a Subdivision surface keeps them), mark {sharp, seam: true | false}. Every mode: transform {scale: n or [x,y,z], rotate: {axis, angle in degrees}, offset [x,y,z], along: "normals" with distance, pivot: "center" (of the picked vertices, the default) | "origin" | [x,y,z]} moves the picked elements\' vertices: scale, then rotate, then the shifts ("pull the ring out" = scale [1, 1.5, 1.5] on a loop around x). A transform with falloff (a radius in metres, or {radius, curve: smooth | linear | sharp | root | sphere | constant, connected: true = along the edges}) is a SOFT move: the vertices around the pick go part of the way (soft = how many). play: true or {seconds (2), speed (1), step: true = wait for each Step} plays the ops in the person\'s view over time, one step per op (moves and transforms animate, extrude / inset appear at once; the mesh is the end shape at once: one undo step); play: "pause" | "resume" | "slower" | "faster" | "step" | "skip" | "replay" | "stop" (no ops) steers it, as the person\'s bar does. An op without its own select goes on with what the previous op left selected (after extrude / inset / move / flip / transform: the same faces; after a loop cut: the new band; after an edge extrude / slide / subdivide: the new edges), like Edit Mesh; otherwise the select is read again on the mesh as it is at that op (indices too). Call with ops: [] first to preview faces / vertices: each a count, a summary (faces by direction, the box) and 20 rows (index, normal, centre); limit (up to 100) and from page the rows; with a select it answers picked: what the select picks as data ({count, summary, items (20; limit up to 100, from = the next page), more, next}, its bounds (local and world), area or length, and the closed loops and open chains its edges or rim form). An edit answers changed: the faces / vertices / triangles and the world bounds before and after; read that to check the result, and take a picture only when looks matter. Afterwards the object counts as hand-edited (set_geometry then needs force). One undo step per call, all or nothing: when an op fails, the ops before it are taken back (onError: "skip" takes back that op alone, goes on and names it in skipped). NAMED PARTS (a selection saved on the mesh under a name, not a material: a face can be in several; vertices and edges of a part are those of its faces): {name, select} saves the faces the select picks (how: "replace" (default) | "add" | "remove"), {name, rename} renames, {forget: name} drops one, {parts: "suggest"} = the app\'s own guess (shells, else the regions creases bound, left / right by the mirror; nothing saved). select {part: name} works in every select (edit_mesh, set_material faces). Faces an op makes from a part\'s faces join it (inset, extrude, subdivide, bevel, loop cut), deleted ones leave it, an undo brings it back; an edit that does not carry parts (simplify, an older app) leaves partsLost, said in the preview. The preview (no select) lists parts {name, faces, triangles, area, bounds} and a slot list\'s slotNames. A named material slot is a part too (select {slot}). In the person\'s own tab (the connector), session works in THEIR Edit Mesh so they watch it: "open" opens Edit Mesh on the object in the select\'s mode (faces, edges or vertices), lights each op\'s pick as their own pick is lit, runs the op, leaves what it made selected and stays open (ops: [] = open it and show the pick); "keep" is the same, and with no select the ops start from what the PERSON has picked; "close" does the same and then presses Done (the session = one undo step; close alone = Done). select {picked: true, ...} = their pick (ui_state.editing shows it) as the start of the other words, e.g. {picked: true, grow: 1}. keepMode (on unless false) = their Edit Mesh stays in the mode THEY chose (an op in another mode runs; nothing lit or switched there); view: faces | edges | vertices = the mode tab it shows. The answer carries session {open, object, mode, picked, counts}. Refused, with nothing changed, while they play, wear a headset, drag or have Edit Mesh open on another object. Without session (and for the local agent) the edit is made without opening Edit Mesh. ' +
				'summary: true answers what the mesh is MADE OF as facts, no lists: counts, quads / triangles / n-gons, size, area, faces by direction with their area, closed edge loops and face rings (where each lies), open borders, loose vertices (on a neighbouring face\'s edge: that face was not cut), sharp edges, pieces, symmetry, parts by name, shading. With ops it is the mesh AFTER them, in the same answer: use it in place of the full preview or a picture; every edit\'s answer also carries changed (size, box and counts before and after). A wrong extrude that is not your own last call (undo_last takes that back): describe_node_types {recipe: "undo-extrude"}. A select given as a direction word ("top") or a list of numbers, and ops given as one op object, are read as {normal}, {indices} and a list of one; the answer\'s read says so.',
			parameters: {
				type: 'object',
				properties: {
					object: { type: 'string', description: 'the mesh uuid' },
					summary: { type: 'boolean' }, // 110: said in the description (the listing's 600 bytes)
					onError: { enum: ['stop', 'skip'] }, // fw-mesh-tools T4: said in the description
					select: SELECT_OR_LIST,
					// 110-mesh-words: a preview's page (the listing allowance keeps their words in the description above)
					from: { type: 'integer' },
					limit: { type: 'integer' },
					// 110-named-parts: save / rename / forget a part, the app's guess (words in the description above)
					name: { type: 'string' },
					how: { enum: ['replace', 'add', 'remove'] },
					rename: { type: 'string' },
					forget: { type: 'string' },
					parts: { enum: ['suggest'] },
					// 110-mesh-session: the person's own Edit Mesh (said in the description)
					session: { enum: SESSION_WORDS },
					keepMode: { type: 'boolean' }, // fw-mesh-tools T1: said in the description
					view: { enum: VIEW_WORDS },
					// 110-live-edits: the ops played over time (said in the description)
					play: {},
					ops: {
						type: ['array', 'object'], // edit-mesh-hints: one op object is read as a list of one
						maxItems: MAX_OPS,
						items: {
							type: ['object', 'string'], // a bare word reaches the tool, whose refusal shows the op object
							properties: {
								op: { type: 'string', enum: ALL_MESH_OPS },
								select: SELECT_OR_LIST,
								distance: { type: 'number' },
								amount: { type: 'number' },
								width: { type: 'number' },
								segments: { type: 'integer' },
								profile: { type: 'number', description: '-1..1' },
								direction: { type: 'string', enum: ['out', 'in'] },
								offset: V3,
								orientation: { description: '"local" | "world" | "normal" | {face}. The frame of a vertex move\'s offset or a shear: normal = Z along the pick\'s normal; a face as in update_objects.' },
								factor: { type: 'number' },
								iterations: { type: 'integer' },
								levels: { type: 'integer', minimum: 0, maximum: 3, description: 'subdivide_smooth, subdivision' },
								// mesh-ai-subdiv: subdivision {levels, uv, apply} (said in the description)
								uv: { enum: ['linear', 'smooth'] },
								apply: { type: 'boolean' },
								point: { ...V3, description: 'bisect: a point on the plane (object-local)' },
								normal: { ...V3, description: 'bisect: the plane normal (object-local); knife: the view direction' },
								clear: { type: 'string', enum: ['inner', 'outer', 'below', 'above'], description: 'bisect: remove the side behind (inner = below) or in front of (outer = above) the normal' },
								fill: { type: 'boolean', description: 'bisect: close the cut with a face (with clear)' },
								only_selected: { type: 'boolean' },
								cuts: { type: 'integer' },
								across: { type: 'boolean' },
								// 110-mesh-words: loop_cut {around | through}, transform {scale, rotate, pivot, along} (said in the description)
								around: { enum: ['x', 'y', 'z'] },
								through: { type: 'integer' },
								scale: {},
								rotate: { type: 'object' },
								// transform's pivot and along; shear (#830) reads the same two: along x | y | z, pivot "center" or [x,y,z]
								pivot: {},
								along: { enum: ['normals', 'x', 'y', 'z'] },
								points: { type: 'array', items: V3 },
								// 110-live-edits: transform's soft move (said in the description)
								falloff: {},
								twist: { type: 'integer' },
								invert: { type: 'boolean' },
								axis: { enum: ['x', 'y', 'z'] },
								keep: { enum: ['+', '-'] },
								// fw-mesh-features stage 3: mark {sharp, seam}, derive_marks {from, angle} (said in the description)
								sharp: { type: 'boolean' },
								seam: { type: 'boolean' },
								from: { enum: ['angle', 'uv_islands', 'sharp', 'all'] },
								angle: { type: 'number' },
								// modifier-stack: the `modifier` op (said in the description)
								type: { enum: MODIFIER_KINDS },
								at: { type: 'integer' },
								remove: { type: 'boolean' },
								merge: { type: 'number' },
								clip: { type: 'boolean' },
								even: { type: 'boolean' }
							},
							required: ['op']
						}
					}
				},
				required: ['object']
			}
		}
	},
	{
		type: 'function',
		function: {
			name: 'align_objects',
			description:
				'Line objects up or space them evenly on one WORLD axis (x right, y up, z towards the front), by their bounds, like the Inspector\'s Arrange: align = every object\'s min / center / max edge to the same line (default the group\'s own bounds; to = an object they line up WITH, which stays); distribute = 3+ objects evenly by centers or by equal gaps, the two outermost staying. along = a line at ANY angle instead of an axis: a wall\'s uuid (its length, turned with it) or {from, to}; the objects stand in a row on one side (side: front = the wall\'s own +Z face, back, on, or toward [x, z]; default the side they are on now), gap metres off its face, spread even over its length (or metres centre to centre, or keep), keeping their order; the answer gives the line, the distance out and the steps between neighbours, so check those numbers. drop: true then rests each on the surface below it (alone: drop only). Rotated and nested objects are measured by their world bounds. One undo step.',
			parameters: {
				type: 'object',
				properties: {
					objects: { type: 'array', items: { type: 'string' }, description: 'the uuids' },
					axis: { type: 'string', enum: ['x', 'y', 'z'] },
					edge: { type: 'string', enum: ['min', 'center', 'max'], description: 'align: default center' },
					to: { type: 'string', description: 'align: line up with this object (it stays)' },
					distribute: { type: 'string', enum: ['centers', 'gaps'] },
					along: { description: 'a wall uuid, or {from: [x, z], to: [x, z]}' },
					side: { description: '"front" / "back" / "on", or toward [x, z]' },
					gap: { type: 'number', description: 'metres off the face (0.02)' },
					spread: { description: '"even" / "keep" / metres' },
					drop: { type: 'boolean' }
				},
				required: ['objects']
			}
		}
	},
	{
		type: 'function',
		function: {
			name: 'boolean_objects',
			description:
				'Combine two MESH objects like Mesh ▸ Boolean (two vector shapes combine as a Shape op and stay vector shapes): subtract = cut the cutter out of the object (a window out of a wall), union = one solid, intersect = only where they overlap. The object keeps its uuid and first material; the cutter is deleted unless keepCutter. Closed meshes give clean results (the answer says closed: true / false and counts open edges). Edit Mesh open on either is Done first (its edits kept). One undo step brings both back.',
			parameters: {
				type: 'object',
				properties: {
					object: { type: 'string', description: 'the mesh that keeps the result' },
					cutter: { type: 'string' },
					op: { type: 'string', enum: ['union', 'subtract', 'intersect'] },
					keepCutter: { type: 'boolean' }
				},
				required: ['object', 'cutter', 'op']
			}
		}
	},
	{
		type: 'function',
		function: {
			name: 'convert_to_mesh',
			description:
				'Merge a group, or two or more objects, into ONE new mesh like Convert to mesh: shapes baked where they stand, every material kept as a slot, the originals deleted (a new uuid; rigged models are refused). Needed before edit_mesh or a boolean on a group. One undo step.',
			parameters: {
				type: 'object',
				properties: { objects: { type: 'array', items: { type: 'string' }, description: 'one group, or the objects to merge' }, name: { type: 'string', description: 'the new mesh\'s name (default: the first object\'s name)' } },
				required: ['objects']
			}
		}
	},
	{
		type: 'function',
		function: {
			name: 'create_mesh',
			description:
				'A mesh from RAW vertices and faces, for a shape no other tool makes (a pane, a roof, a rock, a hull): vertices [[x, y, z], …] and faces [[i, j, k] or [i, j, k, l] …] (indices into vertices, counter-clockwise seen from outside; polygons of up to 32 corners are fanned, so keep them convex), optional uvs (one [u, v] per vertex; without them it is unwrapped at its sharp edges, unwrap: false skips that). Up to ' +
				MESH_MAX_VERTICES +
				' vertices and ' +
				MESH_MAX_FACES +
				' faces; normals are computed (smooth: true for smooth shading, flatShading: true for hard facets). Colour it as you make it: materials [{color, roughness, metalness, …}] (up to ' +
				MESH_MAX_MATERIALS +
				' slots) with faceMaterials [slot per face, same order as faces] for parts in different colours; or colors (one per vertex: [r, g, b] 0-1 meant as sRGB, the way a colour picker or a hex code means them, or a "#rrggbb" string; colorSpace: "linear" takes the numbers as linear) for a painted gradient — they multiply the material colour, which is white when you give colors and no color. Material slots last through edit_mesh; vertex colours last only while an edit keeps the vertex count. subdivide: 1 or 2 smooths it (Catmull-Clark: a box of six quads becomes a rounded pebble, a few quads become a soft organic shape; each level about four times the faces, checked against the caps). Edit it afterwards with edit_mesh, or send new vertices with update_mesh. Returns the uuid.',
			parameters: {
				type: 'object',
				properties: {
					vertices: { type: 'array', items: V3, maxItems: MESH_MAX_VERTICES },
					faces: { type: 'array', items: { type: 'array', items: { type: 'integer' } }, maxItems: MESH_MAX_FACES },
					uvs: { type: 'array', items: V2 },
					unwrap: { type: 'boolean' },
					smooth: { type: 'boolean' },
					flatShading: { type: 'boolean', description: 'true = one flat normal per triangle (low-poly look)' },
					colors: { type: 'array', items: VCOLOR, maxItems: MESH_MAX_VERTICES, description: 'one colour per vertex, in the order of vertices: [r, g, b] (0-1, sRGB unless colorSpace is "linear") or "#rrggbb"' },
					colorSpace: COLOR_SPACE,
					materials: {
						type: 'array',
						minItems: 1,
						maxItems: MESH_MAX_MATERIALS,
						description: 'material slots faceMaterials points into',
						items: {
							type: 'object',
							properties: {
								color: { type: 'string', description: 'hex like "#aa6633"' },
								roughness: { type: 'number', minimum: 0, maximum: 1 },
								metalness: { type: 'number', minimum: 0, maximum: 1 },
								opacity: { type: 'number', minimum: 0, maximum: 1 },
								emissive: { type: 'string', description: 'hex glow colour' },
								emissiveIntensity: { type: 'number', minimum: 0, maximum: 100 },
								name: { type: 'string' }
							}
						}
					},
					faceMaterials: { type: 'array', items: { type: 'integer', minimum: 0 }, maxItems: MESH_MAX_FACES, description: 'the materials slot of each face (0 = the first), one per face' },
					subdivide: { type: 'integer', minimum: 0, maximum: 2, description: 'smooth the mesh 1 or 2 levels (Catmull-Clark); smooth shading follows unless smooth: false' },
					...PLACE
				},
				required: ['vertices', 'faces']
			}
		}
	},
	{
		type: 'function',
		function: {
			name: 'duplicate',
			description:
				'Copy an object you built (its children, materials, behaviour and physics come along; nothing is resent): count copies stepping by offset [x, y, z] metres in its parent\'s space (default: a row to the side), or mirror "x"|"y"|"z" = the mirror image across that plane through the PARENT\'s centre (in a group: its centre line — a left arm or ear becomes the right one; at the scene root: the world\'s), its triangles re-wound so normals stay right (Box and even-segment round shapes keep their params). parentUuid nests the copies (they keep their place in the world). One undo step; everyone sees it. For tens to hundreds of copies spread over a terrain or mesh, use scatter with source: <uuid>.',
			parameters: {
				type: 'object',
				properties: {
					uuid: { type: 'string', description: 'the object to copy' },
					count: { type: 'integer', minimum: 1, maximum: DUPLICATE_MAX, description: 'copies (default 1)' },
					offset: { ...V3, description: '[x, y, z] metres between copies in the parent\'s space; with mirror it moves the mirror image (default [0, 0, 0])' },
					mirror: { type: 'string', enum: ['x', 'y', 'z'], description: 'the axis the mirror flips: x makes a left part the right one' },
					parentUuid: { type: 'string', description: 'a group (or any object) to put the copies in' },
					name: { type: 'string', description: 'the copies\' name (numbered when several)' },
					array: { type: 'object', description: 'a LIVE array instead: {mode line/grid/circle/path, count, step, ...}; null removes' }
				},
				required: ['uuid']
			}
		}
	},
	{
		type: 'function',
		function: {
			name: 'update_mesh',
			description:
				'New data for a mesh create_mesh made, by uuid, as ONE undo step: mode "replace" sends every vertex and face again (the same fields and caps as create_mesh, subdivide included); mode "patch" replaces vertices from offset on (vertices[0] lands on index offset) and keeps the faces — for moving part of a mesh made in this tab (after a reload, send "replace"). uvs/colors patch the same way. Primitives use set_geometry; to model any mesh use edit_mesh.',
			parameters: {
				type: 'object',
				properties: {
					uuid: { type: 'string' },
					mode: { type: 'string', enum: ['replace', 'patch'] },
					offset: { type: 'integer', minimum: 0, description: 'patch: the first vertex index the new vertices replace' },
					vertices: { type: 'array', items: V3, maxItems: MESH_MAX_VERTICES },
					faces: { type: 'array', items: { type: 'array', items: { type: 'integer' } }, maxItems: MESH_MAX_FACES },
					uvs: { type: 'array', items: V2 },
					colors: { type: 'array', items: VCOLOR, maxItems: MESH_MAX_VERTICES, description: 'as create_mesh: [r, g, b] (sRGB unless colorSpace is "linear") or "#rrggbb" per vertex' },
					colorSpace: COLOR_SPACE,
					faceMaterials: { type: 'array', items: { type: 'integer', minimum: 0 }, maxItems: MESH_MAX_FACES },
					smooth: { type: 'boolean' },
					subdivide: { type: 'integer', minimum: 0, maximum: 2 }
				},
				required: ['uuid', 'vertices']
			}
		}
	},
	{
		type: 'function',
		function: {
			name: 'create_shapes',
			description:
				'Make up to ' +
				SHAPES_MAX +
				' shapes in ONE call and ONE undo step: shapes = [{action: "mesh", mesh: {…create_mesh\'s fields…}}, {action: "lathe", lathe: {…}}, …] with action one of ' +
				Object.keys(SHAPE_ACTIONS).join(', ') +
				' (the same fields as create_mesh / create_lathe / extrude_shape / create_tube, parentUuid included). Every entry is checked first and nothing is made if one is wrong (the error names its index, shapes[3]); the uuids come back in the order given.',
			parameters: {
				type: 'object',
				properties: {
					shapes: {
						type: 'array',
						minItems: 1,
						maxItems: SHAPES_MAX,
						items: {
							type: 'object',
							properties: {
								action: { type: 'string', enum: Object.keys(SHAPE_ACTIONS) },
								...Object.fromEntries(Object.entries(SHAPE_ACTIONS).map(([a, tool]) => [a, { type: 'object', description: tool + '\'s fields' }]))
							},
							required: ['action']
						}
					}
				},
				required: ['shapes']
			}
		}
	}
];

/** a short block for the assistant's system prompt */
export const GEOMETRY_PROMPT = [
	'',
	'Shapes: set_geometry reshapes an existing object in place (params like width/height/radius, or',
	'its type) — never delete and recreate. create_lathe (profile → vase, bowl, column), create_tube',
	'(path → rail, pipe), extrude_shape (outline → sign, letter, floor plan), create_mesh (raw',
	'vertices/faces, subdivide: 1-2 to smooth it; update_mesh sends it new vertices); create_shapes makes many in one call. With parentUuid every coordinate is the',
	'group\'s own (local) space. edit_mesh models a mesh: extrude/inset/bevel/subdivide faces picked by normal',
	'("up"), box or index; bevel/slide/dissolve edges (select mode "edges"; border: "top" = the top rim); weld/smooth/dissolve',
	'vertices; transform scales or turns a pick; loop_cut around: "x" adds loops around an axis. Preview a selection with ops: []',
	'and read its answer (picked, changed) instead of a picture.',
	'duplicate copies an object (count + offset for a row, mirror: "x" for the other side of a group).',
	'align_objects lines objects up / spaces them evenly; boolean_objects cuts one mesh out of another; convert_to_mesh',
	'merges a group into one mesh.'
].join('\n');

