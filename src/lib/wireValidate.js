// 27-A (hardening audit H1 + M7) — WHAT A MESSAGE MUST LOOK LIKE BEFORE IT IS APPLIED.
//
// The dispatcher trusted every payload's SHAPE. `data.hosts.forEach`, `data.forEach` in
// the userdata applier, `lockeditems.filter`, `moveGeometry(data.pos[0], …)` — each one
// throws on a malformed message, and the dispatcher had no try/catch, so ONE bad message
// from ONE peer took down that connection's entire handler. The A1 comment in
// commandsHandler already records an instance of exactly that ("one stray message takes
// the whole connection handler down").
//
// A ZERO-IMPORT LEAF, so the dispatcher can validate before touching any applier, and so
// this is unit-testable with no browser, no peer and no scene.
//
// THE RULE THAT KEEPS IT ADDITIVE: a type this build DOES NOT KNOW means ALLOW. A peer one release
// ahead sends types this table has never heard of, and the correct answer to "I do not know
// this message" is to pass it to a dispatcher that counts it as unknown, never to reject it on
// shape. 2.0 NET-02: that allowance is for unknown types only. Every type the wire registry
// dispatches (src/lib/wire/registry.js, rows with no `layer`) carries an entry here, and a
// registered type with no entry is REFUSED, so a new message type needs its row, its shape test
// and its applier together (tests/unit/wireRegistry.test.js fails when one is missing).
//
// NaN IS THE OTHER HALF. A non-finite transform is worse than a malformed one: it applies
// cleanly, poisons the object's matrix, and from there every consumer that measures the
// scene (Box3 for bounds, frame-to-fit, the physics body's next step) reads NaN forever
// with nothing pointing back at the message that did it.

// The one import: the material parameter rules, itself a zero-import leaf (shared with the setter and
// the AI tools, so the three cannot disagree about what a material key takes).
import { checkMaterialParam, isMapSlotKey, isMapSlotImage, normalizeTexTransform, normalizeRelief } from './materialParamRules.js';
import { isPingMessage } from './pingCore.js';
import { relayShapeOk, refusalShapeOk } from './agentChatRelay.js'; // pure, imports nothing
// 101 F2: the object schema's receive verdicts (a pure leaf; the cleaning runs in the appliers)
import { objectJsonVerdict, materialSetVerdict } from './sceneSchema.js';
import { validPhotoRequest, validPhotoResult } from './photo/photoWire.js';
// 102 M6: the live mesh-paint stroke's shape (a zero-import leaf)
import { validMeshPaint } from './meshPaintWire.js';
// NET-02: which types the dispatcher applies (the registry imports nothing)
import { dispatchedTypes, objectParamFields } from './wire/registry.js';
import { isSectionCutRecord } from './sectionCutCore.js';

/** @param {unknown} v */
export function isUuid(v) {
	return typeof v === 'string' && v.length > 0 && v.length <= 64;
}

/** Q10 part 2: the highest mesh revision a peer may name (meshGeoApply.REV_CEIL; a unit row keeps the two equal) */
export const MESH_REV_CEIL = 2 ** 31;
/** the most entries one `object.revs` may carry (the object schema's list cap) */
export const MESH_REVS_MAX = 100_000;

/** a mesh revision number: whole, 1..MESH_REV_CEIL @param {unknown} v */
export function isMeshRev(v) {
	return Number.isSafeInteger(v) && /** @type {number} */ (v) >= 1 && /** @type {number} */ (v) <= MESH_REV_CEIL;
}

/** the author of a mesh revision: a peer id, or '' for none @param {unknown} v */
export function isMeshRevBy(v) {
	return typeof v === 'string' && v.length <= 64;
}

/**
 * `object.revs`: a plain record `{ uuid: [n, by] }`, own uuid keys only (never a prototype name), each entry exactly
 * a revision and its author, or `[0, '']` for "no stamp" (a heal names every mesh). Capped.
 * @param {unknown} v
 */
export function isMeshRevs(v) {
	if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
	const proto = Object.getPrototypeOf(v);
	if (proto !== Object.prototype && proto !== null) return false;
	const keys = Object.keys(v);
	if (keys.length > MESH_REVS_MAX) return false;
	for (const key of keys) {
		if (!isUuid(key) || key === '__proto__' || key === 'constructor' || key === 'prototype') return false;
		const entry = /** @type {any} */ (v)[key];
		if (!Array.isArray(entry) || entry.length !== 2 || !isMeshRevBy(entry[1])) return false;
		if (!(isMeshRev(entry[0]) || (entry[0] === 0 && entry[1] === ''))) return false;
	}
	return true;
}

/** Every element finite, exactly `n` of them. @param {unknown} v @param {number} n */
export function isFiniteArray(v, n) {
	return Array.isArray(v) && v.length === n && v.every((x) => typeof x === 'number' && Number.isFinite(x));
}

/** @param {unknown} v */
export function isVec3(v) {
	return isFiniteArray(v, 3);
}

/**
 * Mesh positions off the wire (a list, an ArrayBuffer or a typed-array view read as float32): whole
 * triangles (9 numbers each) and every number finite.
 * @param {unknown} v
 */
export function isTriangleSoup(v) {
	/** @type {ArrayLike<number>} */
	let floats;
	if (Array.isArray(v)) floats = v;
	else if (v instanceof ArrayBuffer) {
		if (v.byteLength % 36) return false;
		floats = new Float32Array(v);
	} else if (ArrayBuffer.isView(v)) {
		if (v.byteLength % 36) return false;
		floats = new Float32Array(v.buffer.slice(v.byteOffset, v.byteOffset + v.byteLength));
	} else return false;
	if (floats.length % 9) return false;
	for (let i = 0; i < floats.length; i++) {
		const x = floats[i];
		if (typeof x !== 'number' || !Number.isFinite(x)) return false;
	}
	return true;
}

/** A rotation on the wire is an Euler triple or a quaternion. @param {unknown} v */
export function isQuatOrEuler(v) {
	return isFiniteArray(v, 3) || isFiniteArray(v, 4) || isEulerWithOrder(v);
}

/**
 * three's `Euler.toArray()` is `[x, y, z, order]` — the shape the gizmo, the Explorer drop,
 * the Inspector and a dozen other senders put on the wire. The appliers read [0..2] only, so
 * refusing it dropped every one of those moves on the receiving peer (`invalid:move`).
 * @param {unknown} v
 */
export function isEulerWithOrder(v) {
	return Array.isArray(v) && v.length === 4 && isFiniteArray(v.slice(0, 3), 3) && typeof v[3] === 'string' && /^[XYZ]{3}$/.test(v[3]);
}

/** 50 Y1: a shared-text document key @param {unknown} v */
export function isTextKey(v) {
	return typeof v === 'string' && v.length > 2 && v.length <= 512 && /^[nf]:/.test(v);
}

/** raw bytes as binarypack delivers them: an ArrayBuffer or a typed view @param {unknown} v */
export function isBytes(v) {
	return v instanceof ArrayBuffer || ArrayBuffer.isView(v);
}

/** @param {unknown} v */
export function isArray(v) {
	return Array.isArray(v);
}

/** the most ids one glTF `object` message may name (every sender names exactly one) */
export const OBJECT_UUIDS_MAX = 64;

/**
 * The `uuids` of a glTF `object` message: a real array of 1..OBJECT_UUIDS_MAX id strings, no id twice.
 * The applier gives node i the id at i, so anything else would put an object with no usable id in the scene.
 * @param {unknown} v @returns {v is string[]}
 */
export function isObjectUuidList(v) {
	if (!Array.isArray(v) || v.length < 1 || v.length > OBJECT_UUIDS_MAX) return false;
	// by index, so a hole counts as the undefined it reads as
	for (let i = 0; i < v.length; i++) if (!isUuid(v[i]) || v.indexOf(v[i]) !== i) return false;
	return true;
}

/** Every element a finite number (any length). @param {unknown} v */
export function isNumberArray(v) {
	return Array.isArray(v) && v.every((x) => typeof x === 'number' && Number.isFinite(x));
}

/**
 * Keep a transform APPLICABLE: every non-finite component falls back to the value the
 * object already has, so a partly-broken message moves what it can and poisons nothing.
 * Returns null when there is nothing usable at all, so the caller can skip the write.
 * @param {any} pos @param {any} rot @param {any} scale
 * @param {{pos: number[], rot: number[], scale: number[]}} current
 * @returns {{pos: number[], rot: number[], scale: number[], repaired: boolean} | null}
 */
export function sanitizeTransform(pos, rot, scale, current) {
	if (!Array.isArray(pos) && !Array.isArray(rot) && !Array.isArray(scale)) return null;
	let repaired = false;
	/** @param {any} src @param {number[]} fallback @param {number} n */
	const fix = (src, fallback, n) => {
		/** @type {number[]} */
		const out = [];
		for (let i = 0; i < n; i++) {
			const v = Array.isArray(src) ? src[i] : undefined;
			if (typeof v === 'number' && Number.isFinite(v)) out.push(v);
			else {
				out.push(fallback[i] ?? 0);
				repaired = true;
			}
		}
		return out;
	};
	return {
		pos: fix(pos, current.pos, 3),
		rot: fix(rot, current.rot, 3),
		scale: fix(scale, current.scale, 3),
		repaired
	};
}

/** 34 R2: a finite number @param {unknown} v */
function isNum(v) {
	return typeof v === 'number' && Number.isFinite(v);
}

/** 34 R2: the most rows one `kitentity` message may carry (the kit's entity ceiling, 200, + slack) */
export const KIT_ENTITY_MAX_ROWS = 256;
/** 80a K3: one peer's lock set (`lock` uuids / ats) and a whole lock table (`locked`) */
export const LOCK_SET_MAX = 4096;
/** a `lock` message's `agents` (113-consent row 6): a plain object, at most LOCK_SET_MAX entries, uuid -> name (<= 64) @param {any} a */
const lockAgentsOk = (a) => {
	if (!a || typeof a !== 'object' || Array.isArray(a)) return false;
	const e = Object.entries(a);
	return e.length <= LOCK_SET_MAX && e.every(([u, n]) => isUuid(u) && typeof n === 'string' && n.length > 0 && n.length <= 64);
};
export const LOCK_TABLE_MAX_ROWS = 16384;

/**
 * 34 R2: one full kit entity record. Its pose and hp are applied the moment it lands (a NaN
 * would park an enemy at NaN forever, the move rule), and its tags / data are bounded so one
 * message cannot carry a megabyte of junk per entity.
 * @param {any} r
 */
export function isKitEntityRecord(r) {
	if (!r || typeof r !== 'object' || Array.isArray(r)) return false;
	if (
		!isUuid(r.id) ||
		!isVec3(r.pos) ||
		!isNum(r.yaw) ||
		!isNum(r.hp) ||
		!isNum(r.max) ||
		typeof r.dead !== 'boolean'
	)
		return false;
	for (const k of ['kind', 'tpl', 'own'])
		if (r[k] !== undefined && (typeof r[k] !== 'string' || r[k].length > 64)) return false;
	if (r.regen !== undefined && !isNum(r.regen)) return false;
	if (r.born !== undefined && !isNum(r.born)) return false;
	if (r.rm !== undefined && !isNum(r.rm)) return false;
	if (
		r.tags !== undefined &&
		!(
			isArray(r.tags) &&
			r.tags.length <= 16 &&
			r.tags.every((/** @type {any} */ t) => typeof t === 'string' && t.length <= 32)
		)
	)
		return false;
	if (r.data !== undefined) {
		if (!r.data || typeof r.data !== 'object' || Array.isArray(r.data)) return false;
		if (JSON.stringify(r.data).length > 2048) return false;
	}
	if (r.mv !== undefined && (!r.mv || typeof r.mv !== 'object')) return false;
	return true;
}

/** 34 R2: one compact pose row `[id, x, y, z, yaw, hp, flags]` @param {any} row */
export function isKitEntityRow(row) {
	return isArray(row) && row.length === 7 && isUuid(row[0]) && row.slice(1).every(isNum);
}

/** a row's id, hash or folder reference @param {unknown} v */
const shortStr = (v) => typeof v === 'string' && v.length > 0 && v.length <= 128;

/** the longest chat line (the saved history keeps no longer one) */
export const CHAT_TEXT_MAX = 4000;

/**
 * relay-hints-profile: the caller's tool listing on a relay request, strictly read. Only {profile: 'compact',
 * tools: up to 500 tool-name strings} is accepted; a bad profile or list drops the whole field (null), a bad name is
 * dropped from the list. @param {any} l @returns {{profile: 'compact', tools: string[]} | null}
 */
export function cleanListing(l) {
	if (!l || typeof l !== 'object' || Array.isArray(l)) return null;
	if (l.profile !== 'compact') return null;
	if (!Array.isArray(l.tools) || l.tools.length > 500) return null;
	const tools = l.tools.filter((/** @type {any} */ n) => typeof n === 'string' && n.length <= 64 && /^[a-z0-9_]+$/i.test(n));
	return { profile: l.profile, tools };
}

// ── 2.0 NET-11: one shape test per object parameter ────────────────────────────────────────────
// The kinds are the rows of OBJECT_PARAMS (wire/registry.js), in the same order. The tests are the
// branches of the former `objectparams` test, unchanged. A kind that had none (it "predates the
// entry") now gets the shallow one every kind already had in common: `uuid` is an id string. A kind this
// build does not know (a newer peer's) is still allowed.
const hasUuid = (/** @type {any} */ d) => isUuid(d.uuid);
/** a setting's value: a number, a flag, a short text, or a few of those @param {any} v @param {number} deep @returns {boolean} */
const smallValue = (v, deep) =>
	v == null || typeof v === 'number' || typeof v === 'boolean' || (typeof v === 'string' && v.length <= 128) ||
	(deep > 0 && typeof v === 'object' && (isArray(v) ? v.length <= 64 && v.every((x) => smallValue(x, deep - 1)) : Object.keys(v).length <= 24 && Object.values(v).every((x) => smallValue(x, deep - 1))));
/** null, or a plain object of a few settings (its reader clamps every field) @param {any} v */
const smallBlock = (v) => v === null || (!!v && typeof v === 'object' && !isArray(v) && smallValue(v, 4) && JSON.stringify(v).length <= 12288);
/** @type {Record<string, (d: any) => boolean>} */
const PARAM_SHAPES = {
	visible: hasUuid,
	material: hasUuid,
	// a material parameter: a key the app knows, a value of that key's kind (a texture slot only ever
	// null on the wire — images travel as `map`)
	// 101 F2: a slot list + groups — the schema's verdict here, the field-by-field cleaning in applyMaterials
	materials: (d) => isUuid(d.uuid) && materialSetVerdict(d.payload),
	// the base-colour map: an embedded image or null, never an address a peer could make us fetch
	map: (d) =>
		isUuid(d.uuid) && (d.map === null || (typeof d.map === 'string' && /^data:image\//i.test(d.map))),
	materialParam: (d) => isUuid(d.uuid) && checkMaterialParam(null, d.key, d.value).ok,
	// 102 M6: "this object only" on a shared material — the peer clones it too
	materialUnlink: (d) => isUuid(d.uuid),
	// 72 LK1: a texture map slot takes an inline image or null, never a URL a peer could make us fetch
	mapSlot: (d) => isUuid(d.uuid) && isMapSlotKey(d.key) && isMapSlotImage(d.map),
	texTransform: (d) => isUuid(d.uuid) && normalizeTexTransform(d.transform) !== null,
	relief: (d) => isUuid(d.uuid) && (d.relief === null || normalizeRelief(d.relief) !== null),
	normalStrength: (d) => isUuid(d.uuid) && Number.isFinite(d.value),
	animation: hasUuid,
	character: (d) => isUuid(d.uuid) && !!d.character && typeof d.character === 'object' && !isArray(d.character),
	// 57 M2: a character config (map fixes + applied clips) is a plain object (normalized again by its applier)
	expression: (d) => isUuid(d.uuid) && typeof d.name === 'string' && d.name.length <= 64 && Number.isFinite(d.weight),
	clipRefs: (d) =>
		(
			isUuid(d.uuid) &&
			isArray(d.clipRefs) &&
			d.clipRefs.length <= 64 &&
			d.clipRefs.every((/** @type {any} */ r) => !!r && typeof r.hash === 'string' && r.hash.length <= 128 && typeof r.name === 'string' && r.name.length <= 200)
		),
	// 57 M11: an Animation states graph is a plain object with a states ARRAY, or null; a
	// parameter is a short name + a number/boolean value + a finite stamp
	animGraph: (d) => isUuid(d.uuid) && (d.animGraph === null || (!!d.animGraph && typeof d.animGraph === 'object' && isArray(d.animGraph.states))),
	// 57 M12: a socket attach is {uuid, socket, offset[7]} or null (detached)
	attachTo: (d) =>
		(
			isUuid(d.uuid) &&
			(d.attachTo === null ||
				(!!d.attachTo && isUuid(d.attachTo.uuid) && typeof d.attachTo.socket === 'string' && d.attachTo.socket.length <= 200 && isNumberArray(d.attachTo.offset) && d.attachTo.offset.length === 7))
		),
	animParam: (d) =>
		isUuid(d.uuid) && typeof d.name === 'string' && d.name.length <= 40 && (typeof d.value === 'boolean' || Number.isFinite(d.value)) && Number.isFinite(d.at),
	castShadow: hasUuid,
	receiveShadow: hasUuid,
	shading: hasUuid,
	// 57 M1: a model's clip-asset refs — a short array of {hash, name} (normalizeClipRefs
	// trims the rest on apply)
	// fw-mesh-features: subdivision property, {levels 0..3, uv} or null (off)
	subdiv: (d) =>
		(
			isUuid(d.uuid) &&
			(d.subdiv === null ||
				(!!d.subdiv && typeof d.subdiv === 'object' && Number.isInteger(d.subdiv.levels) && d.subdiv.levels >= 0 && d.subdiv.levels <= 3 && (d.subdiv.uv === undefined || d.subdiv.uv === 'linear' || d.subdiv.uv === 'smooth')))
		),
	// modifier-stack: null (none) or a short list of flat entries (normalized where they are evaluated)
	modifiers: (d) =>
		(
			isUuid(d.uuid) &&
			(d.modifiers === null ||
				(isArray(d.modifiers) &&
					d.modifiers.length <= 8 &&
					d.modifiers.every(
						(/** @type {any} */ m) =>
							!!m &&
							typeof m === 'object' &&
							!isArray(m) &&
							typeof m.type === 'string' &&
							m.type.length <= 16 &&
							Object.keys(m).length <= 8 &&
							Object.values(m).every((v) => typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v)) || (typeof v === 'string' && v.length <= 16))
					)))
		),
	physics: hasUuid,
	// 102 M7: a constraint stack is a short array of plain objects (normalized again by the applier), or null
	constraints: (d) =>
		(
			isUuid(d.uuid) &&
			(d.constraints === null ||
				(isArray(d.constraints) && d.constraints.length <= 16 && d.constraints.every((/** @type {any} */ c) => !!c && typeof c === 'object' && !isArray(c) && typeof c.id === 'string' && c.id.length <= 24)))
		),
	// 111 deform: a block is three counts + at most 125 points and 16 forms (normalized again on apply)
	lattice: (d) =>
		(
			isUuid(d.uuid) &&
			(d.lattice === null ||
				(!!d.lattice && typeof d.lattice === 'object' && isArray(d.lattice.n) && d.lattice.n.length === 3 && isArray(d.lattice.p) && d.lattice.p.length <= 375 &&
					(d.lattice.forms === undefined || (!!d.lattice.forms && typeof d.lattice.forms === 'object' && Object.keys(d.lattice.forms).length <= 16))))
		),
	latticePt: (d) => isUuid(d.uuid) && Number.isInteger(d.i) && d.i >= 0 && d.i < 125 && isArray(d.v) && d.v.length === 3 && d.v.every(Number.isFinite),
	latticeForm: (d) => isUuid(d.uuid) && typeof d.name === 'string' && d.name.length <= 32 && Number.isFinite(d.seconds) && d.seconds >= 0 && d.seconds <= 60,
	fluid: hasUuid,
	sprite: hasUuid,
	layer2d: hasUuid,
	// cloth / rope: a small plain object (a few numbers, 64 pins at most), or null = no more
	cloth: (d) => isUuid(d.uuid) && smallBlock(d.cloth),
	rope: (d) => isUuid(d.uuid) && smallBlock(d.rope),
	breakable: (d) => isUuid(d.uuid) && smallBlock(d.breakable),
	// "Visitors can click this" (playVisitors.js), or null = no mark: a part this version does not know is dropped when stored
	visitorClick: (d) => isUuid(d.uuid) && smallBlock(d.visitorClick),
	// what a thing sounds like (worldSound/surfaces.js cleanTag), or null = Auto; an unknown word reads as Auto
	surface: (d) => isUuid(d.uuid) && (d.surface === null || (smallBlock(d.surface) && Object.keys(d.surface).length > 0 && Object.entries(d.surface).every(([k, v]) => {
		if (k === 'type' || k === 'version') return typeof v === 'string' && v.length <= 24;
		if (k === 'steps' || k === 'hits') return typeof v?.hash === 'string' && v.hash.length <= 128 && (v.name === undefined || (typeof v.name === 'string' && v.name.length <= 120));
		if (k === 'volume' || k === 'pitch' || k === 'soft') return Number.isFinite(v) && Math.abs(v) <= 100;
		return k === 'walks' ? typeof v === 'boolean' : true; // a part of a newer version: dropped when it is stored
	}))),
	fluidEmitter: hasUuid,
	flowPath: hasUuid,
	portal: hasUuid,
	checkpoint: hasUuid,
	// 64 D2: a text-on-a-path record (normalizeTextPath clamps the rest) or null; a text
	// longer than any record keeps is refused before it is copied anywhere
	textPath: (d) => {
		const v = d.textPath;
		if (v === null) return isUuid(d.uuid);
		return isUuid(d.uuid) && !!v && typeof v === 'object' && !isArray(v) && (v.text === undefined || (typeof v.text === 'string' && v.text.length <= 4000));
	},
	// 102 M3: a decal record (normalizeDecal clamps every field)
	decal: (d) => isUuid(d.uuid) && !!d.decal && typeof d.decal === 'object' && !isArray(d.decal),
	// 102: a Gaussian splat's record (normalizeSplat clamps the rest) or null; the hash is a content
	// address, never a URL
	splat: (d) => {
		const v = d.splat;
		if (v === null) return isUuid(d.uuid);
		return isUuid(d.uuid) && !!v && typeof v === 'object' && !isArray(v) && (v.hash === undefined || (typeof v.hash === 'string' && /^[0-9a-f]{0,128}$/i.test(v.hash)));
	},
	// 102b-arrange: an object's layer id (from the scene's layer table) or null
	layer: (d) => isUuid(d.uuid) && (d.layer === null || (typeof d.layer === 'string' && d.layer.length <= 64)),
	// 102b-arrange: an array record is a small plain object or null (normalizeArray cleans it on read)
	array: (d) =>
		isUuid(d.uuid) && (d.array === null || (!!d.array && typeof d.array === 'object' && !isArray(d.array) && JSON.stringify(d.array).length <= 2000)),
	fluidInteraction: hasUuid,
	// 102b-flows: an object's tags — a short list of short strings, or null (cleaned again on apply)
	tags: (d) =>
		isUuid(d.uuid) && (d.tags === null || (isArray(d.tags) && d.tags.length <= 64 && d.tags.every((/** @type {any} */ t) => typeof t === 'string' && t.length <= 200))),
	// 102b-embed row 16: material variants — null, or an object with 1..16 looks. The full check
	// (materialVariantsCore.normalizeVariants: names, <= 64 meshes a look, every payload through
	// materialSetVerdict, <= 4 MB) runs in commandsHandler before the write (a lazy chunk, off the boots)
	variants: (d) =>
		isUuid(d.uuid) && (d.variants === null || (!!d.variants && typeof d.variants === 'object' && isArray(d.variants.looks) && d.variants.looks.length >= 1 && d.variants.looks.length <= 16)),
	// 102b-flows: the object a flow copy came from (a uuid), or null
	flowFrom: (d) => isUuid(d.uuid) && (d.flowFrom === null || isUuid(d.flowFrom)),
	pick: hasUuid,
	lod: (d) => isUuid(d.uuid) && (d.lod === null || (!!d.lod && typeof d.lod === 'object' && isArray(d.lod.levels))),
	// roadmap 112: a start mark, null (not a start point), true or {team 0-8, order} (normalized again on apply)
	spawnPoint: (d) =>
		isUuid(d.uuid) &&
		(d.spawnPoint === null ||
			d.spawnPoint === true ||
			(!!d.spawnPoint &&
				typeof d.spawnPoint === 'object' &&
				!isArray(d.spawnPoint) &&
				Object.keys(d.spawnPoint).every((k) => k === 'team' || k === 'order') &&
				(d.spawnPoint.team === undefined || (Number.isInteger(d.spawnPoint.team) && d.spawnPoint.team >= 0 && d.spawnPoint.team <= 8)) &&
				(d.spawnPoint.order === undefined || Number.isFinite(d.spawnPoint.order)))),
	origin: hasUuid,
	particles: hasUuid,
	water: (d) => {
		const v = d[d.parameter];
		return isUuid(d.uuid) && (v === null || (!!v && typeof v === 'object' && !isArray(v)));
	},
	bubbles: (d) => PARAM_SHAPES.water(d),
	pour: (d) => PARAM_SHAPES.water(d),
	wet: (d) => PARAM_SHAPES.water(d),
	hair: (d) => PARAM_SHAPES.water(d),
	fur: (d) => PARAM_SHAPES.water(d),
	device: hasUuid,
	camera: hasUuid,
	// section-cut: three booleans, or null (removed); anything else is refused before the applier
	sectionCut: (d) => isUuid(d.uuid) && isSectionCutRecord(d.sectionCut),
	// 47 T1/T2: splat bytes are raw (ArrayBuffer / typed view) of exactly res² × 4, or null
	terrainSplat: (d) => {
		const res = d.res;
		const len = d.bytes instanceof ArrayBuffer ? d.bytes.byteLength : ArrayBuffer.isView(d.bytes) ? d.bytes.byteLength : -1;
		return isUuid(d.uuid) && (d.bytes === null || (Number.isInteger(res) && res >= 2 && res <= 1024 && len === res * res * 4));
	},
	terrainLayers: (d) => isUuid(d.uuid) && (d.terrainLayers === null || isArray(d.terrainLayers)),
	terrainScatter: (d) =>
		isUuid(d.uuid) && (d.terrainScatter === null || (!!d.terrainScatter && typeof d.terrainScatter === 'object' && isArray(d.terrainScatter.sets))),
	// 48 B2: a measurement's record — null is not a record (an item is deleted, never emptied)
	measure: (d) =>
		isUuid(d.uuid) && !!d.measure && typeof d.measure === 'object' && isArray(d.measure.points) && d.measure.points.length <= 64,
	renderOrder: hasUuid,
	frustumCulled: hasUuid,
};

/** the kinds with a shape test, in table order (the unit test compares them with the registry) */
export const shapedObjectParams = () => Object.keys(PARAM_SHAPES);

/**
 * Why an `objectparams` message is refused: null = it is fine, else the kind and the fields to look at,
 * for the log line and for a sender that asks. A kind this build does not know (a newer peer's) is allowed.
 * 105-slots: `slot`, where a message carries one, is a small index (whatever the kind, known or not).
 * @param {any} d @returns {{parameter: string, fields: string[]} | null}
 */
export function objectParameterRefusal(d) {
	const kind = d?.parameter;
	if (d?.slot !== undefined && !(Number.isInteger(d.slot) && d.slot >= 0 && d.slot < 256)) return { parameter: String(kind), fields: ['slot'] };
	const fields = objectParamFields(kind);
	if (!fields) return null;
	if (!isUuid(d.uuid)) return { parameter: kind, fields: ['uuid'] };
	let ok = false;
	try {
		ok = !!PARAM_SHAPES[kind](d);
	} catch {
		ok = false; // a shape test that throws on a hostile shape is itself a refusal
	}
	return ok ? null : { parameter: kind, fields: fields.filter((f) => f !== 'slot') };
}

/** the sentence for the wire log: which kind, which fields @param {any} d @returns {string | undefined} */
export function objectParameterRefusalText(d) {
	const r = d?.type === 'objectparams' ? objectParameterRefusal(d) : null;
	return r ? 'parameter ' + r.parameter + ': check ' + (r.fields.join(', ') || 'uuid') : undefined;
}


/**
 * Per-type shape tests. ABSENT MEANS ALLOW — see the header. Deliberately shallow: this
 * is the difference between "will this throw inside an applier" and "is this message
 * semantically right", and only the first is the dispatcher's business.
 * @type {Record<string, (data: any) => boolean>}
 */
export const VALIDATORS = {
	// 64-vector: a parametric geometry edit (a vector shape's record rides it). The applier cleans the
	// params through the type's own boundary (cleanVector for 'Vector'); this is only the shape
	geometry: (d) =>
		isUuid(d.uuid) && typeof d.gtype === 'string' && d.gtype.length > 0 && d.gtype.length <= 32 && (d.params === undefined || (!!d.params && typeof d.params === 'object' && !Array.isArray(d.params))),
	// 102 M6: a live mesh-paint stroke (a preview; the committed map / meshgeo is the truth)
	meshpaint: (d) => validMeshPaint(d),
	meshpaintend: (d) => typeof d.id === 'string' && d.id.length <= 64,
	// 98 P2 (98-photo): Photo mode's hand-off — a view to render, its answer (PNG bytes capped), a stop
	photoreq: (d) => validPhotoRequest(d),
	photores: (d) => validPhotoResult(d),
	photostop: (d) => typeof d.id === 'string' && d.id.length <= 64,
	hosts: (d) => isArray(d.hosts),
	// 85b S2: a ping — the 87 marker fields plus the optional object-local `on` (pingCore)
	ping: (d) => isPingMessage(d),
	// 37 R15: a chat history reply — a bounded list (each entry is checked again on merge)
	chathistory: (d) => isArray(d.messages) && d.messages.length <= 500,
	// a chat line: text, at most the saved history's own cap (anything else is dropped and counted)
	chat: (d) =>
		typeof d.message === 'string' &&
		d.message.length <= CHAT_TEXT_MAX &&
		(d.id === undefined || (typeof d.id === 'string' && d.id.length <= 128)) &&
		(d.at === undefined || Number.isFinite(d.at)) &&
		(d.agent === undefined || (typeof d.agent === 'string' && d.agent.length <= 64)), // 113-consent row 5
	// 48 S2: a sequence document (normalized again on apply) / its delete / the full map
	seq: (d) => typeof d.id === 'string' && d.id.length <= 64 && !!d.doc && typeof d.doc === 'object' && !Array.isArray(d.doc),
	// 102 M3: a stamped mark (applyDecalStamp re-checks and clamps every field)
	decalstamp: (d) =>
		typeof d.id === 'string' && d.id.length <= 64 && isUuid(d.target) && isNumberArray(d.pose) && d.pose.length === 16 && (d.image === undefined || (typeof d.image === 'string' && d.image.length <= 128)),
	// cloth tore: rips n.. of this run (applyClothTear re-checks every rip)
	clothtear: (d) => isUuid(d.uuid) && d.n >= 0 && isArray(d.rips) && d.rips.length <= 160 && d.rips.every(isNumberArray),
	// a thing broke: hits n.. of this run, none from 0 = whole again (hitOf re-checks every field)
	// (a thing has at most 400 pieces and each is out once, so that is all one hit can name)
	breakhit: (d) => isUuid(d.uuid) && d.n >= 0 && isArray(d.hits) && d.hits.length <= 64 && d.hits.every((/** @type {any} */ h) => isArray(h?.falls) && h.falls.length <= 200 && [h.p, h.d, h.loose, ...h.falls].every((l) => isNumberArray(l) && l.length <= 200) && h.falls.reduce((/** @type {number} */ n, /** @type {any[]} */ l) => n + l.length, h.loose.length) <= 400),
	seqdelete: (d) => typeof d.id === 'string' && d.id.length <= 64,
	seqs: (d) => !!d.seqs && typeof d.seqs === 'object' && !Array.isArray(d.seqs),
	// 50 Y1: shared text — a document key (`n:<graph>:<node>` / `f:<name>`) and Yjs's own binary
	// encodings as raw bytes (an update, an awareness update, a state vector), or `none`
	ytext: (d) => isTextKey(d.key) && (d.none === true || isBytes(d.u)),
	ytextaw: (d) => isTextKey(d.key) && isBytes(d.a),
	getytext: (d) => isTextKey(d.key) && (d.sv === undefined || isBytes(d.sv)),
	// 56 C10/C8: a chat document (normalized again on apply) / its delete / the full state / kept pictures
	tpchat: (d) => !!d.doc && typeof d.doc === 'object' && !Array.isArray(d.doc) && typeof d.doc.id === 'string' && d.doc.id.length <= 64 && (d.doc.messages === undefined || (isArray(d.doc.messages) && d.doc.messages.length <= 5000)),
	tpchatdel: (d) => typeof d.id === 'string' && d.id.length <= 64,
	tpchats: (d) => isArray(d.chats) && d.chats.length <= 500,
	tprefs: (d) => !!d.refs && typeof d.refs === 'object' && isArray(d.refs.list) && d.refs.list.length <= 500,
	// 60 Q5: a shared reference image (normalized again on apply); the image is a data URL, capped
	// at what a 2048 px picture can be (the sender downscales to that)
	underlay: (d) =>
		typeof d.id === 'string' && d.id.length <= 64 && !!d.rec && typeof d.rec === 'object' && !Array.isArray(d.rec) &&
		(d.src === undefined || (typeof d.src === 'string' && d.src.startsWith('data:image/') && d.src.length <= 12 * 1024 * 1024)),
	underlaydelete: (d) => typeof d.id === 'string' && d.id.length <= 64,
	// a row's `hostKind` (slot 6), when present, is one of two words: anything else refuses the whole roster
	userdata: (d) =>
		isArray(d.userdata) &&
		d.userdata.every((/** @type {any} */ r) => !Array.isArray(r) || !r[6] || typeof r[6] !== 'object' || r[6].hostKind === undefined || r[6].hostKind === 'agent' || r[6].hostKind === 'person'),
	locked: (d) => isArray(d.lockeditems) && d.lockeditems.length <= LOCK_TABLE_MAX_ROWS,
	lock: (d) =>
		isUuid(d.uuid) &&
		(d.uuids === undefined || (isArray(d.uuids) && d.uuids.length <= LOCK_SET_MAX)) &&
		(d.ats === undefined || (isArray(d.ats) && d.ats.length <= LOCK_SET_MAX)) &&
		// 113-consent row 6: which objects an agent in that tab holds (uuid -> its name, <= 64)
		(d.agents === undefined || lockAgentsOk(d.agents)),
	// 80a K3: the holder refused an edit of ours (only the holder's is acted on: lockControl)
	lockreject: (d) => isUuid(d.uuid),
	// 80a K15: the room's lock mode (only the host's or an admin's is followed: lockMode.js)
	lockmode: (d) => (d.mode === 'select' || d.mode === 'edit') && Number.isFinite(d.at),
	// the room's "Files added to a scene:" (only the host's or an admin's is followed: sceneFilesScope.js)
	scenefiles: (d) => (d.scope === 'session' || d.scope === 'scene') && Number.isFinite(d.at),
	unlock: (d) => d.peerId === undefined || typeof d.peerId === 'string',
	clearscene: (d) => typeof d.peerId === 'string',
	delete: (d) => isUuid(d.uuid),
	name: (d) => isUuid(d.uuid) && typeof d.name === 'string',
	// 37 R1: a multi-object edit's envelope (wireBatch.js); each item is validated again
	// on its own before it is applied, so only the envelope's shape is checked here
	batch: (d) => isArray(d.items) && d.items.length > 0 && d.items.length <= 500,
	move: (d) => isUuid(d.uuid) && isVec3(d.pos) && isQuatOrEuler(d.rot) && isVec3(d.scale),
	throw: (d) => isUuid(d.uuid),
	// 24-A: a knock. The velocities are applied to a body the moment this lands, so the
	// triples are checked here rather than trusted by `applyHit`.
	hit: (d) => isUuid(d.uuid) && isArray(d.linvel) && isArray(d.angvel) && typeof d.speed === 'number',
	// P2: a peer's LOOK presence row. `overrides` and `look` are read as objects the moment
	// this lands, so a malformed row is dropped here rather than breaking the watch chain.
	// 68 V7: a filming peer's live camera pose (presence) — or `off`
	filmpose: (d) =>
		optStr(d.peerId, PEER_ID_MAX) &&
		(d.off === true ||
			(isUuid(d.uuid) &&
				isVec3(d.pos) &&
				isFiniteArray(d.q, 4) &&
				(d.fov === undefined || (typeof d.fov === 'number' && Number.isFinite(d.fov))) &&
				(d.roll === undefined || (typeof d.roll === 'number' && Number.isFinite(d.roll))))),
	lookstate: (d) => optStr(d.peerId, PEER_ID_MAX) && (d.overrides === undefined || typeof d.overrides === 'object'),
	simulate: (d) => typeof d.running === 'boolean' || typeof d.paused === 'boolean',
	// 78 F25: a spectator's frame time, and the initiator handing the world over
	simvote: (d) => typeof d.frameMs === 'number' && Number.isFinite(d.frameMs) && d.frameMs > 0,
	simhandoff: (d) =>
		typeof d.to === 'string' &&
		(d.velocities === undefined ||
			(!!d.velocities && typeof d.velocities === 'object' && Object.values(d.velocities).every((v) => isFiniteArray(v, 6)))),
	loading: (d) => isArray(d.uuids),
	// 101 F2: the ObjectLoader form (no `uuids` list) passes the schema's size and shape verdict here;
	// the applier cleans it field by field (loadGuard.parseCheckedObject). The other form is checked
	// by its own rule in the applier.
	// `uuids` (the glTF form): one id per node of the glTF, by position (isObjectUuidList)
	object: (d) => d.element !== undefined && (d.uuids == null ? objectJsonVerdict(d.element) : isObjectUuidList(d.uuids)) && (d.revs === undefined || isMeshRevs(d.revs)),
	group: (d) => d.uuid !== undefined,
	duplicate: (d) => isUuid(d.sourceUuid) && isArray(d.uuids),
	// 102-int-3: `replaceGraphs` (optional) = object graph ids this message REPLACES whole instead of merging
	// ggp-reply-mark: `re` (optional) = the id of the getnodes this answers, 0 = nobody asked; absent from an older peer
	// protocol 2: the message IS the graphs map (the 1.x second copy of the scene graph, top-level nodes / edges, is gone)
	nodes: (d) =>
		!!d.graphs && typeof d.graphs === 'object' && !isArray(d.graphs) &&
		(d.re === undefined || (Number.isSafeInteger(d.re) && d.re >= 0)) &&
		(d.replaceGraphs === undefined ||
			(isArray(d.replaceGraphs) && d.replaceGraphs.length <= 64 && d.replaceGraphs.every((/** @type {any} */ g) => typeof g === 'string' && g.length <= 64))),
	// 36-sim (found proving B2): graphHash() returns a NUMBER (djb2 >>> 0). Requiring a string
	// rejected EVERY nodesync since 27-A, so graph drift between peers was never noticed.
	// LIB-01 (c): the session seed [value (uint32, not 0), at]; sessionSeed.mergeSessionSeed reads it again
	seed: (d) => isArray(d.seed) && d.seed.length === 2 && Number.isInteger(d.seed[0]) && d.seed[0] > 0 && d.seed[0] <= 0xffffffff && Number.isFinite(d.seed[1]),
	nodesync: (d) => (typeof d.hash === 'string' || Number.isFinite(d.hash)) && typeof d.count === 'number',
	nodecreate: (d) => !!d.node && typeof d.node === 'object',
	nodedata: (d) => typeof d.id === 'string' && !!d.data && typeof d.data === 'object',
	nodedelete: (d) => isArray(d.ids),
	edgecreate: (d) => !!d.edge && typeof d.edge === 'object',
	edgedelete: (d) => isArray(d.ids),
	// 31: a pulse, and (the clap) WHERE it happened — the point is read as a place the moment it
	// lands, so a non-finite one would plant a star at NaN; absent is every pre-31 trigger
	nodetrigger: (d) =>
		typeof d.id === 'string' &&
		(d.at === undefined || d.at === null || isVec3(d.at)) &&
		// 36 X6: a contact's OTHER body (a uuid, '' = the ground); older peers ignore it
		(d.other === undefined || d.other === null || d.other === '' || isUuid(d.other)) &&
		// 2.0-int: a held-key re-stamp is marked; older peers ignore the field
		(d.held === undefined || d.held === 1) &&
		// 102b-flows: WHICH watched object fired (a many-target selector's member); older peers ignore it
		(d.obj === undefined || d.obj === null || isUuid(d.obj)) &&
		// world sounds: [how hard in m/s, the surface's word]; older peers ignore it
		(d.hit === undefined || (isArray(d.hit) && d.hit.length === 2 && Number.isFinite(d.hit[0]) && Math.abs(d.hit[0]) <= 1000 && typeof d.hit[1] === 'string' && /^[a-z]{0,12}$/.test(d.hit[1]))),
	// one vertex move: whole non-negative indices and a finite position (the applier writes it to each index)
	verts: (d) => isUuid(d.uuid) && isArray(d.indices) && d.indices.every((/** @type {any} */ i) => Number.isInteger(i) && i >= 0) && isVec3(d.position),
	// a whole mesh: whole, finite triangles (a ragged or non-finite soup breaks the bounds and the spatial queries)
	// Q10 part 2: `rev` (the stamp of this state) and `on` (the author of the one it was built on) are optional
	meshgeo: (d) =>
		isUuid(d.uuid) &&
		isTriangleSoup(d.positions) &&
		(d.rev === undefined || isMeshRev(d.rev)) &&
		(d.on === undefined || isMeshRevBy(d.on)) &&
		// the edge marks: absent (carried), null (cleared) or a record; the applier checks its lists (meshTopology)
		(d.edges === undefined || d.edges === null || (typeof d.edges === 'object' && !Array.isArray(d.edges))),
	// Q10 part 2: "I hold a newer one", the answer to a commit that was dropped as stale
	meshnewer: (d) => isUuid(d.uuid) && isMeshRev(d.rev) && isMeshRevBy(d.by),
	assetstart: (d) => typeof d.hash === 'string' && Number.isInteger(d.chunks) && d.chunks > 0 && d.chunks <= 4096 && typeof d.size === 'number',
	assetchunk: (d) => typeof d.hash === 'string' && Number.isInteger(d.seq),
	assetfile: (d) => typeof d.hash === 'string',
	manifest: (d) => !!d.manifest && typeof d.manifest === 'object',
	// 37 R5: a person's material-preset library; every entry is re-normalised on arrival
	matpresets: (d) => optStr(d.from, PEER_ID_MAX) && isArray(d.presets) && d.presets.length <= 200,
	// 48 F2: a pull of one referenced preset, and one part of the answer (re-checked by hash on reassembly)
	getmatpreset: (d) => typeof d.ref === 'string' && d.ref.length <= 32,
	matpresetpart: (d) => optStr(d.from, PEER_ID_MAX) && typeof d.ref === 'string' && Number.isInteger(d.i) && Number.isInteger(d.n) && d.n >= 1 && d.n <= 256 && d.i >= 0 && d.i < d.n && typeof d.data === 'string' && d.data.length <= 300_000,
	environment: (d) => !!d && typeof d === 'object',
	// 98 P1: the scene's bake record (null = cleared) on a latest-wins stamp; the record itself is normalized by sceneBake
	scenebake: (d) => Number.isFinite(Number(d.changedAt)) && (d.record === null || (!!d.record && typeof d.record === 'object' && !Array.isArray(d.record))),
	atscene: (d) => optStr(d.peerId, PEER_ID_MAX),
	// 55 A6: the agent mesh relay (agent/hostRelay.js) — the host re-checks everything that matters
	meshgenask: () => true,
	meshgenstate: (d) => typeof d.ready === 'boolean',
	meshgenreq: (d) =>
		typeof d.id === 'string' && d.id.length <= 64 && typeof d.prompt === 'string' && d.prompt.length <= 2000 &&
		(d.name == null || typeof d.name === 'string') && (d.position == null || isVec3(d.position)),
	meshgenack: (d) => typeof d.id === 'string' && typeof d.ok === 'boolean',
	// 55: the agent sim relay (agent/hostRelay.js) — the host checks the asker is an agent with edit rights
	// relay-hints-profile: `listing` (the caller's short tool list) rides along, additive; it is read through cleanListing
	// (a bad value is dropped there, the request still runs), and an old host ignores the field
	agentsimreq: (d) => typeof d.id === 'string' && d.id.length <= 64 && typeof d.action === 'string' && d.action.length <= 16,
	agentsimack: (d) =>
		typeof d.id === 'string' && typeof d.ok === 'boolean' && (d.gap == null || typeof d.gap === 'boolean') && (d.error == null || (typeof d.error === 'string' && d.error.length <= 300)) &&
		(d.result == null || (typeof d.result === 'object' && !Array.isArray(d.result))),
	// 85 rule 7: the Allow / Deny question for a scene-wide look change (agent/confirmGate.js)
	agentconfirmreq: (d) => typeof d.id === 'string' && d.id.length <= 64 && typeof d.tool === 'string' && d.tool.length <= 40 && typeof d.summary === 'string' && d.summary.length <= 400 && (d.ref == null || (typeof d.ref === 'string' && d.ref.length <= 80)) && (d.own == null || d.own === 'chat') && (d.program == null || (typeof d.program === 'string' && d.program.length <= 60_000)) &&
		// settings-map-114 (strict): the additive fields have one shape each, and a question carries NO trust field
		(d.kind == null || (typeof d.kind === 'string' && d.kind.length <= 24)) && (d.who == null || (typeof d.who === 'string' && d.who.length <= 80)) &&
		(d.relay == null || (typeof d.relay === 'object' && !Array.isArray(d.relay) && typeof d.relay.asker === 'string' && d.relay.asker.length <= 80)) &&
		d.grant === undefined && d.until === undefined && d.trust === undefined && d.level === undefined && d.duration === undefined,
	// 113-final Q6b: the host's / an admin's "Mute AI lines" for a person (display only)
	connectormute: (d) => typeof d.to === 'string' && d.to.length > 0 && d.to.length <= 64 && typeof d.mute === 'boolean',
	agentconfirmans: (d) => typeof d.id === 'string' && d.id.length <= 64 && typeof d.allow === 'boolean' && (d.error == null || (typeof d.error === 'string' && d.error.length <= 300)) && (d.busy == null || (d.busy === true && !d.allow)) &&
		// settings-map-114 (strict): how long the host's yes stands (words for the asker's reply), only on a yes
		(d.grant == null || (d.allow === true && (d.grant === 'session' || d.grant === 'task' || d.grant === 'hour'))) &&
		(d.until == null || (d.grant != null && typeof d.until === 'number' && Number.isFinite(d.until) && d.until >= 0 && d.until <= 3600)),
	// fix-agenttest 4: a page's hidden/visible notice (peerDrop.AWAY_GRACE_MS)
	linkaway: (d) => typeof d.hidden === 'boolean',
	// 56 C13: the session volume (sessionVolumes.js) — rows are re-normalised on arrival, the host
	// re-checks every pull against the scope it sent and every save against the asker's role
	volidx: (d) =>
		isArray(d.items) && d.items.length <= 5000 && isArray(d.folders) && d.folders.length <= 2000 &&
		d.items.every((/** @type {any} */ r) => !!r && shortStr(r.id) && shortStr(r.hash) && (r.kind == null || (typeof r.kind === 'string' && r.kind.length <= 32)) && (r.folderId == null || shortStr(r.folderId))) &&
		d.folders.every((/** @type {any} */ f) => !!f && shortStr(f.id) && (f.parentId == null || shortStr(f.parentId))) &&
		// session projects P1: the project the volume is (id + name only)
		(d.project == null || (!!d.project && typeof d.project === 'object' && typeof d.project.id === 'string' && /^[A-Za-z0-9-]{8,64}$/.test(d.project.id) && typeof d.project.name === 'string' && d.project.name.length <= 120)),
	volthumbs: (d) => !!d.thumbs && typeof d.thumbs === 'object' && Object.keys(d.thumbs).length <= 64,
	volget: (d) => typeof d.hash === 'string' && d.hash.length > 0 && d.hash.length <= 128,
	volsave: (d) => typeof d.id === 'string' && d.id.length <= 64 && (d.name == null || (typeof d.name === 'string' && d.name.length <= 200)) && optNum(d.count),
	volsaveack: (d) => typeof d.id === 'string' && typeof d.ok === 'boolean',
	// session projects P2: handle 'sync' asks what the project holds (project + a fresh nonce) and is answered
	// with the nonce, the host's public key, its signature and [[file id, hash]] rows (re-cleaned on arrival,
	// sessionProjectCore.cleanSyncFiles). Those fields ride no other handle.
	volresolve: (d) =>
		shortStr(d.handle) &&
		(d.handle === 'sync' ? typeof d.project === 'string' && /^[A-Za-z0-9-]{8,64}$/.test(d.project) && typeof d.nonce === 'string' && /^[a-f0-9]{32}$/.test(d.nonce) : d.project == null && d.nonce == null),
	volhash: (d) =>
		shortStr(d.handle) &&
		(d.hash == null || shortStr(d.hash)) &&
		(d.handle === 'sync'
			? (d.project == null || (typeof d.project === 'string' && /^[A-Za-z0-9-]{8,64}$/.test(d.project))) &&
				(d.nonce == null || (typeof d.nonce === 'string' && /^[a-f0-9]{32}$/.test(d.nonce))) &&
				(d.pub == null || shortStr(d.pub)) &&
				(d.part == null || d.part === true) &&
				(d.proof == null || shortStr(d.proof)) &&
				(d.files == null || (isArray(d.files) && d.files.length <= 5000 && d.files.every((/** @type {any} */ r) => isArray(r) && r.length === 2 && shortStr(r[0]) && shortStr(r[1]))))
			: d.project == null && d.nonce == null && d.pub == null && d.proof == null && d.files == null && d.part == null),
	volcancel: (d) => typeof d.hash === 'string' && d.hash.length > 0 && d.hash.length <= 128,
	disconnected: (d) => typeof d.peerId === 'string',
	// 55 A9: remove / remove-and-block / allow back. WHO may send it is decided by the
	// receiver (peerModeration), not here — this is the shape.
	// (peerModerationCore.isKickMessage mirrors it; this file stays a zero-import leaf.)
	kick: (d) =>
		typeof d.peer === 'string' &&
		d.peer.length > 0 &&
		d.peer.length <= 64 &&
		(d.block === undefined || typeof d.block === 'boolean') &&
		(d.allow === undefined || typeof d.allow === 'boolean'),
	annotations: (d) => isArray(d.annotations),
	joints: (d) => isArray(d.joints),
	triggers: (d) => !!d.triggers && typeof d.triggers === 'object',
	peervars: (d) => optStr(d.peerId, PEER_ID_MAX),
	playmode: (d) => optStr(d.peerId, PEER_ID_MAX),
	// 77 C3: live subtitles — a consent row, or one caption line (≤ 300 chars are shown)
	livecap: (d) => d.op === 'state' || (d.op === 'line' && typeof d.speaker === 'string' && d.speaker.length <= 64 && typeof d.text === 'string' && d.text.length <= 2000),
	// 33 P2: a functional pack item was triggered (a door opened). The state is evaluated
	// as a POSE every frame, so a non-finite stamp would put a door at NaN forever.
	behavior: (d) =>
		isUuid(d.uuid) &&
		typeof d.on === 'boolean' &&
		Number.isFinite(d.at) &&
		Number.isFinite(d.from) &&
		Number.isInteger(d.n) &&
		d.n >= 0,
	// 34 R2 (T3): the game kit's ONE document (written by the authority peer only) and a
	// request to it. The slices are read as objects and the stamps compared as numbers the
	// moment a document lands, so a malformed one is dropped here rather than poisoning the
	// latest-wins order; what a slice HOLDS is each piece's own normalize's business.
	kit: (d) =>
		!!d.doc &&
		typeof d.doc === 'object' &&
		Number.isFinite(d.doc.rev) &&
		Number.isFinite(d.doc.at) &&
		isArray(d.doc.rids) &&
		!!d.doc.slices &&
		typeof d.doc.slices === 'object' &&
		!Array.isArray(d.doc.slices) &&
		(d.ev === undefined || isArray(d.ev)) &&
		// 78 F17: the refusals this change made, with their reasons (each read through the kit's own normalize)
		(d.refused === undefined || (isArray(d.refused) && d.refused.length <= 32)),
	// fix-agenttest 10: a shared Set Variable's event for the authority (gameState.applyGameVarOp)
	gamevarop: (d) =>
		typeof d.rid === 'string' &&
		d.rid.length > 0 &&
		d.rid.length <= 160 &&
		typeof d.name === 'string' &&
		d.name.length > 0 &&
		d.name.length <= 200 &&
		(d.op === 'set' || d.op === 'add' || d.op === 'subtract' || d.op === 'toggle' || d.op === 'text') &&
		// 102b-hud: a `text` op carries words (a variable that holds a name, a code), capped
		(d.op === 'text' ? typeof d.value === 'string' && d.value.length <= 200 : Number.isFinite(d.value)),
	kitreq: (d) =>
		typeof d.rid === 'string' &&
		d.rid.length > 0 &&
		d.rid.length <= 128 &&
		typeof d.piece === 'string' &&
		typeof d.op === 'string' &&
		isArray(d.args),
	// 34 R3 (D1): a behaviour's replicated document — written by the authority peer only,
	// latest-wins on (at, rev, by). The state is the behaviour's own JSON (its handlers read it);
	// the stamps are compared and the timers fired by the next authority, so those are checked
	// 36 (U10): the id is the behaviour NODE's id — an editor-made node's is a uuid, a game
	// template's is a short authored name ('rules'), so any short string is accepted
	bhv: (d) =>
		typeof d.id === 'string' &&
		d.id.length > 0 &&
		d.id.length <= 128 &&
		(d.inputs === undefined || (!!d.inputs && typeof d.inputs === 'object' && !Array.isArray(d.inputs))) &&
		Number.isFinite(d.rev) &&
		Number.isFinite(d.at) &&
		typeof d.by === 'string' &&
		!!d.state &&
		typeof d.state === 'object' &&
		!Array.isArray(d.state) &&
		typeof d.started === 'boolean' &&
		Number.isFinite(d.seq) &&
		isArray(d.timers) &&
		d.timers.length <= 64 &&
		d.timers.every(
			(/** @type {any} */ t) => !!t && typeof t.k === 'string' && Number.isFinite(t.at) && typeof t.m === 'string' && isArray(t.a)
		) &&
		(d.fired === undefined || (!!d.fired && typeof d.fired === 'object' && !Array.isArray(d.fired))) &&
		// 55: the authority's latest handler errors (optional; an older peer ignores the field)
		(d.errs === undefined ||
			(isArray(d.errs) && d.errs.length <= 5 && d.errs.every((/** @type {any} */ e) => !!e && Number.isFinite(e.at) && typeof e.where === 'string' && e.where.length <= 80 && typeof e.message === 'string' && e.message.length <= 240))),
	// 37: optional presence extras — `feet` (a walker's floor, metres) and `knocked` (0/1 idle flag)
	// 55 A7/A8: an agent's log line(s), an editor's undo request, where the agent looked
	agentlog: (d) =>
		(d.entry === undefined || (typeof d.entry === 'object' && d.entry !== null && typeof d.entry.id === 'string')) &&
		(d.entries === undefined || (Array.isArray(d.entries) && d.entries.length <= 200)) &&
		(d.entry !== undefined || d.entries !== undefined),
	agentundo: (d) => typeof d.id === 'string' && d.id.length <= 64,
	agentview: (d) => isVec3(d.pos) && isFiniteArray(d.quat, 4),
	// plan 90 A2: rows are re-checked one by one in busyMarkersCore.acceptRows; a cancel names one object
	busy: (d) => (Array.isArray(d.rows) && d.rows.length <= 32 && d.cancel === undefined) || (d.rows === undefined && typeof d.cancel === 'string' && d.cancel.length > 0 && d.cancel.length <= 64),
	// 56 C1: the agent chat — one type, fields discriminate (agentChatCore.kindOf has the full rules):
	// a backlog array, or short string ids and text; status names one of three states
	agentchat: (d) =>
		Array.isArray(d.backlog)
			? d.backlog.length <= 200
			: (d.id === undefined || (typeof d.id === 'string' && d.id.length <= 64)) &&
				(d.chatId === undefined || (typeof d.chatId === 'string' && d.chatId.length <= 64)) &&
				(d.cancel === undefined || (typeof d.cancel === 'string' && d.cancel.length <= 64)) &&
				(d.text === undefined || typeof d.text === 'string') &&
				(d.status === undefined || d.status === 'listening' || d.status === 'working' || d.status === 'away') &&
				(d.mute === undefined || typeof d.mute === 'boolean') &&
				// agent-msg-names: the asked agent's report of its owner's answer is one of three words, or absent
				(d.ownerAnswer === undefined || d.ownerAnswer === 'allowed' || d.ownerAnswer === 'denied' || d.ownerAnswer === 'unasked') &&
				// a message passed on between agents says so with this one word, or the field is absent
				(d.originRole === undefined || d.originRole === 'viewer') &&
				// agentchat-via-host: `relayTo` (an agent asks the host to forward: a peer id) and `relayed` (the host's
				// forwarded copy: only ever `true`, and then `from` is a peer id); never both, and such a message is
				// a whole text with the fields of its hop and nothing else (agentChatRelay.relayShapeOk)
				((d.relayTo === undefined && d.relayed === undefined) || relayShapeOk(d)) &&
				// the host's refusal notice: `{type, id, refused: 'unreachable'}` and nothing else
				(d.refused === undefined || refusalShapeOk(d)) &&
				(d.images === undefined || (Array.isArray(d.images) && d.images.length <= 4)),
	// 67: agent panels — one type, `op` discriminates; short string ids, finite revisions. The spec itself is
	// re-validated by agentPanelCore.normalizeSpec before anything draws it.
	agentpanel: (d) => {
		const id = (/** @type {unknown} */ v) => typeof v === 'string' && v.length > 0 && v.length <= 64;
		switch (d.op) {
			case 'open':
				return !!d.panel && typeof d.panel === 'object' && id(d.panel.id) && !!d.panel.spec && typeof d.panel.spec === 'object';
			case 'patch':
			case 'values':
				return id(d.panel) && Number.isFinite(d.rev);
			case 'close':
			case 'closed':
				return id(d.panel);
			case 'event':
				return id(d.panel) && typeof d.control === 'string' && d.control.length <= 40 && (d.kind === 'change' || d.kind === 'press');
			case 'share':
				return id(d.panel) && typeof d.shared === 'boolean';
			case 'reopen':
				return id(d.key) && !!d.saved && typeof d.saved === 'object';
			case 'refused':
				return id(d.key) && typeof d.error === 'string';
			case 'request':
				return typeof d.toolId === 'string' && d.toolId.length <= 64;
			case 'tools':
				return Array.isArray(d.tools) && d.tools.length <= 32;
			default:
				return false;
		}
	},
	camera: (d) =>
		optStr(d.peerId, PEER_ID_MAX) &&
		isVec3(d.position) &&
		isFiniteArray(d.rotation, 3) &&
		(d.feet === undefined || Number.isFinite(d.feet)) &&
		(d.knocked === undefined || d.knocked === 0 || d.knocked === 1),
	// 34 R2 (kit-entities): the ONE wire type kit entities replicate on — written by the
	// authority peer only (the applier refuses anyone else), applied straight into poses and
	// hit points, so every row is checked here: finite numbers, bounded counts, bounded strings
	kitentity: (d) =>
		Number.isInteger(d.seq) &&
		d.seq >= 0 &&
		isNum(d.at) &&
		(d.snap === undefined || typeof d.snap === 'boolean') &&
		(d.put === undefined ||
			(isArray(d.put) && d.put.length <= KIT_ENTITY_MAX_ROWS && d.put.every(isKitEntityRecord))) &&
		(d.upd === undefined ||
			(isArray(d.upd) && d.upd.length <= KIT_ENTITY_MAX_ROWS && d.upd.every(isKitEntityRow))) &&
		(d.del === undefined ||
			(isArray(d.del) && d.del.length <= KIT_ENTITY_MAX_ROWS && d.del.every(isUuid))),
	// 34 PF (profiler-xr): the live perf stream. The packed columns are read as numbers into a
	// recording on arrival, so a frames batch must be finite numbers in whole frames; a capture
	// is read as an object list. Ops this build does not know pass (a newer peer's addition).
	perflive: (d) => {
		if (typeof d.op !== 'string') return false;
		if (d.op === 'watch') return d.mode === 'light' || d.mode === 'detailed';
		if (d.op === 'frames')
			return (
				Number.isFinite(d.base) &&
				Number.isFinite(d.t0) &&
				isNumberArray(d.f) &&
				d.f.length % 5 === 0 &&
				d.f.length <= 5 * 4096 &&
				(d.c === undefined || (isNumberArray(d.c) && d.c.length === (d.f.length / 5) * 6)) &&
				(d.ev === undefined || isArray(d.ev))
			);
		if (d.op === 'capture') return Number.isFinite(d.base) && Number.isFinite(d.t) && !!d.cap && typeof d.cap === 'object' && isArray(d.cap.objects);
		if (d.op === 'hello') return Number.isFinite(d.base) && !!d.meta && typeof d.meta === 'object';
		return true;
	},
	// one property of one object: the shape test of its kind (PARAM_SHAPES above; NET-11)
	objectparams: (d) => objectParameterRefusal(d) === null,

	// ── 2.0 NET-02: every dispatched type carries a shape test ─────────────────────────────────
	// The 90 below had none. Each is SHALLOW on purpose: it refuses only a field whose TYPE the
	// applier cannot take (an object where it reads a string, a missing record it dereferences),
	// never a value a real sender of any release sends. The appliers keep their own cleaning.

	// a pull ("send me your X"): `sender` is rewritten to the link's own id after this check
	getchat: isPull,
	getjoints: isPull,
	getanim: isPull,
	getroomanchor: isPull,
	getproject: isPull,
	getscenepost: isPull,
	getscenebake: isPull,
	getshadergraphs: isPull,
	gethuds: isPull,
	getseqs: isPull,
	gettpchats: isPull,
	gethudvalues: isPull,
	getunderlays: isPull,
	getkitentities: isPull,
	gettriggers: isPull,
	getmodulestate: isPull,
	getannotations: isPull,
	getobjects: (d) => isPull(d) && optNum(d.count) && isKnown(d.known) && optWant(d.want),
	getnodes: (d) => isPull(d) && (d.ask === undefined || d.ask === null || typeof d.ask === 'string' || typeof d.ask === 'number'),
	// the `getstate` feature: `ask` is the id its `getnodes` part echoes
	getstate: (d) => isPull(d) && (d.ask === undefined || d.ask === null || typeof d.ask === 'string' || typeof d.ask === 'number'),
	getasset: (d) => isPull(d) && optKey(d.hash),
	clockping: (d) => Number.isFinite(d.t0) && optStr(d.sender, PEER_ID_MAX),
	clockpong: (d) => Number.isFinite(d.t0) && Number.isFinite(d.t1) && Number.isFinite(d.t2) && optStr(d.sender, PEER_ID_MAX),

	// the link itself
	cloud: () => true, // the cloud plugin owns its payload; its handler runs in a try/catch
	relink: () => true, // carries nothing
	sceneadopt: (d) => optStr(d.name, 512) && optStr(d.hash, 256) && optStr(d.peerId, PEER_ID_MAX) && optNum(d.at),
	fastchan: (d) => optNum(d.v),
	ratelimited: (d) => optStr(d.kind, 16),
	joinresult: (d) => optStr(d.result, 32),
	modules: (d) => (d.versions === undefined || d.versions === null || isArray(d.versions)) && optStr(d.appVersion, 64) && (d.features === undefined || isArray(d.features)),
	module: (d) => typeof d.moduleId === 'string' && d.moduleId.length <= 128 && !(d.moduleId in {}),
	modulestate: (d) => optRecord(d.states),
	sceneaccess: (d) => optStr(d.op, 32) && optStr(d.peerId, PEER_ID_MAX),
	sessionproposal: (d) => optStr(d.pid, 128) && optStr(d.from, PEER_ID_MAX),
	sessionanswer: (d) => optStr(d.pid, 128) && optStr(d.from, PEER_ID_MAX) && (d.peers === undefined || d.peers === null || isArray(d.peers)),
	info: (d) => typeof d.message === 'string' && d.message.length <= CHAT_TEXT_MAX,

	// who is here and what they hold
	handmodel: (d) => optStr(d.peerId, PEER_ID_MAX) && optStr(d.hash, 256),
	campreview: (d) => optStr(d.peerId, PEER_ID_MAX) && optKey(d.uuid),
	colocated: (d) => optStr(d.peerId, PEER_ID_MAX),
	spectator: (d) => optStr(d.peerId, PEER_ID_MAX) && optStr(d.watching, PEER_ID_MAX),
	camerasettings: (d) => optStr(d.peerId, PEER_ID_MAX) && optNum(d.fov),
	vrhands: (d) => optStr(d.peerId, PEER_ID_MAX) && optObject(d.left) && optObject(d.right),
	envpresets: (d) => optStr(d.from, PEER_ID_MAX) && (d.presets === undefined || d.presets === null || isArray(d.presets)),
	lockrequest: (d) => optKey(d.uuid) && optStr(d.from, PEER_ID_MAX),
	lockdenied: (d) => optKey(d.uuid) && optStr(d.to, PEER_ID_MAX),
	flowcursor: (d) => optKey(d.id) && optNum(d.x) && optNum(d.y),

	// objects
	color: (d) => optKey(d.uuid) && (d.color === undefined || d.color === null || typeof d.color === 'string' || typeof d.color === 'number') && optNum(d.near) && optNum(d.far),
	objectfile: (d) => optKey(d.uuid) && optStr(d.name, 1024),
	splineedit: (d) => optKey(d.uuid) && optRecord(d.spline),
	particleburst: (d) => optKey(d.uuid) && optNum(d.t),
	devicenote: (d) => isUuid(d.uuid),
	jointcreate: (d) => optRecord(d.joint),
	jointdelete: (d) => optKey(d.id),
	animdata: (d) => optKey(d.uuid) && optRecord(d.anim),
	animplay: (d) => optKey(d.uuid) && optNum(d.changedAt),
	animations: (d) => optRecord(d.sets) && optRecord(d.animations) && optRecord(d.playback),

	// live strokes
	drawlive: (d) => optKey(d.id) && (d.points === undefined || isArray(d.points)),
	drawend: (d) => optKey(d.id),
	uvpaint: (d) => optKey(d.id) && optKey(d.uuid) && optNum(d.slot) && (d.seg === undefined || d.seg === null || isArray(d.seg)),
	uvpaintend: (d) => optKey(d.id),

	// scene-wide records (each applier normalizes its own record; a stamp must be a number)
	music: (d) => optNum(d.changedAt) && optStr(d.hash, 256) && optStr(d.name, 1024),
	soundedits: (d) => optObject(d.edits),
	scenepanels: (d) => optNum(d.changedAt) && Array.isArray(d.list) && d.list.length <= 64,
	scenephysics: (d) => optNum(d.changedAt),
	roomanchor: (d) => optNum(d.at),
	scenepost: (d) => optStr(d.key, 1024) && optNum(d.changedAt),
	transport: (d) => optNum(d.changedAt),
	patch: (d) => optNum(d.changedAt),
	game: (d) => optNum(d.changedAt),
	shadergraph: (d) => optStr(d.key, 1024) && optRecord(d.doc),
	shadergraphdelete: (d) => optStr(d.key, 1024) && optNum(d.changedAt),
	shadergraphs: (d) => optRecord(d.graphs),
	hud: (d) => optStr(d.key, 1024) && optRecord(d.doc),
	huddelete: (d) => optStr(d.key, 1024) && optNum(d.changedAt),
	huds: (d) => optRecord(d.huds),
	hudvalue: (d) => optKey(d.id),
	hudvalues: (d) => optRecord(d.values),
	annotation: (d) => optStr(d.op, 16) && !!d.annotation && typeof d.annotation === 'object' && !isArray(d.annotation),

	// logic
	graphcreate: (d) => optKey(d.uuid),
	graphdelete: (d) => optKey(d.uuid),
	nodemove: (d) => optKey(d.id) && optKey(d.graphId) && optRecord(d.position),

	// files
	assetmissing: (d) => optKey(d.hash),
	assetthumb: (d) => optKey(d.hash) && (d.thumb === undefined || d.thumb === null || typeof d.thumb === 'string')
};

// NET-02 helpers (function declarations: the table above reads them)
/** the longest peer id a field may carry (a broker id is far shorter) */
const PEER_ID_MAX = 256;
/** absent, or a string no longer than `max` @param {unknown} v @param {number} max */
function optStr(v, max) {
	return v === undefined || v === null || (typeof v === 'string' && v.length <= max);
}
/** absent, or a number that is not NaN (a stamp that is NaN would win every later comparison) @param {unknown} v */
function optNum(v) {
	return v === undefined || v === null || (typeof v === 'number' && !Number.isNaN(v));
}
/** absent, or an id: a string of at most 256, or a finite number @param {unknown} v */
function optKey(v) {
	return v === undefined || v === null || (typeof v === 'string' && v.length <= 256) || (typeof v === 'number' && Number.isFinite(v));
}
/** absent, or a plain record (never a list) @param {unknown} v */
function optRecord(v) {
	return v === undefined || v === null || (typeof v === 'object' && !Array.isArray(v));
}
/** absent, or any object (a record or a list) @param {unknown} v */
function optObject(v) {
	return v === undefined || v === null || typeof v === 'object';
}
/** a list of at most 512 [id, time] rows, or absent @param {unknown} v */
function optStampRows(v) {
	return v === undefined || (Array.isArray(v) && v.length <= 512 && v.every((r) => Array.isArray(r) && r.length === 2 && typeof r[0] === 'string' && r[0].length > 0 && r[0].length <= 64 && Number.isFinite(r[1])));
}
/** a heal ask's `known` (editStamps.js): absent, or {e?, g?} of [id, session time] rows @param {any} v */
function isKnown(v) {
	return v === undefined || (!!v && typeof v === 'object' && !Array.isArray(v) && optStampRows(v.e) && optStampRows(v.g));
}
/** a host's ask back of its agent's newer copies: absent, or at most 512 object ids @param {unknown} v */
function optWant(v) {
	return v === undefined || (Array.isArray(v) && v.length <= 512 && v.every((id) => isUuid(id)));
}
/** a pull names who asks, or nobody (the dispatcher writes the link's own id over it) @param {any} d */
function isPull(d) {
	return optStr(d.sender, PEER_ID_MAX);
}
/** a `create` / `light` command line: "<verb> <kind> ...", the applier reads its second word @param {unknown} v */
function isCommand(v) {
	return typeof v === 'string' && v.length <= 4000 && typeof v.split(' ')[1] === 'string';
}

/** the types the dispatcher applies (registry rows with no `layer`) */
const DISPATCHED = new Set(dispatchedTypes());

/**
 * @param {any} data a message already known to be a non-null object with a `type`
 * @returns {boolean} true when it is safe to hand to the appliers
 */
export function validateWireMessage(data) {
	// the table below is read by name, and a list of one name would read as that name: a type is a string
	if (typeof data.type !== 'string') return false;
	const check = Object.hasOwn(VALIDATORS, data.type) ? VALIDATORS[data.type] : null;
	// no shape test: a type this build does not know (a newer peer's) is allowed; a type the registry
	// dispatches is refused (NET-02: tests/unit/wireRegistry.test.js keeps that branch unreachable)
	if (!check) return !DISPATCHED.has(data.type);
	try {
		return !!check(data);
	} catch {
		// a validator that throws on a hostile shape is itself a rejection
		return false;
	}
}
