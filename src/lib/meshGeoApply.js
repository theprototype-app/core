// 102-boot-diet-2: THE PEER / UNDO GEOMETRY SWAP, kept on the boot while faceEdit.js is a lazy chunk.
// A remote `meshgeo` must apply IN ORDER with the `verts` / UV-paint / material messages behind it, so
// it cannot wait for a chunk: this is applyMeshGeo and exactly the helpers it needs, moved verbatim out
// of faceEdit.js (which imports them back and re-exports applyMeshGeo / smoothWeldedNormals). The one
// session-only step (re-derive the open face session's tris + overlays) is `editHooks.faceSessionSwap`,
// registered by faceEdit — an open face session implies the module is loaded.
import * as THREE from 'three';
import { get } from 'svelte/store';
import { pokeScene, objectsGroup } from '../stores/sceneStore';
import { peers, showToast } from '../stores/appStore';
import { nameOf, holderNow } from './lockHeld';
import { session as editSession } from './editSessionState';
import { lookupEditable, editHooks } from './faceEditState';
import { frameOfGeometry, normalPlan, applyNormalPlan, changedCorners } from './triFrame';
import { clearStoredFaces, applyFacesWire, carryFaces, applyEdges, readStoredEdges } from './meshTopology';
import { applyPartsState, carryParts } from './meshPartsBase.js';

/**
 * Keep a MULTI-MATERIAL mesh renderable across a geometry swap (15-G). three
 * draws an array material by iterating `geometry.groups`, so a fresh geometry
 * with none draws NOTHING — a merged mesh vanished the moment any face op ran.
 * Prefer the groups the edit computed; else carry the previous geometry's over
 * (exact whenever the vertex count is unchanged — the sculpt / vertex-drag
 * paths); and always cover the tail so no triangle is left unrendered.
 * @param {any} geometry @param {any} previous the geometry being replaced
 * @param {any} object @param {any[] | null} [groups]
 */
export function preserveMaterialGroups(geometry, previous, object, groups) {
	if (!Array.isArray(object?.material) || object.material.length < 2) return;
	const count = geometry.attributes.position.count;
	const source = groups?.length ? groups : previous?.groups;
	let covered = 0;
	let last = 0;
	if (source?.length)
		for (const group of source) {
			const start = Math.max(group.start | 0, 0);
			const size = Math.min(group.count | 0, count - start);
			if (start >= count || size <= 0) continue;
			last = group.materialIndex || 0;
			geometry.addGroup(start, size, last);
			covered = Math.max(covered, start + size);
		}
	// a shorter list than the geometry (an older peer's ungrouped snapshot, or a
	// path that does not track slots) would leave the tail invisible
	if (covered < count) geometry.addGroup(covered, count - covered, last);
}

/**
 * mcp-shapes: a mesh with vertex colours (create_mesh `colors`) keeps them across a geometry swap. Given colours win;
 * else the previous attribute is carried when the vertex count is unchanged (a move, a smooth, a sculpt stroke) and
 * reset to WHITE when it is not — corners an op invented have no colour, and carrying by index would scramble them.
 * A mesh that never had colours gets none (the common case stays byte-identical).
 * DESIGN K-attr: given colours with 4 values per vertex (an op mesh carried an alpha colour) keep their alpha.
 * @param {any} geometry @param {any} previous @param {ArrayLike<number> | null} colors
 */
export function preserveColors(geometry, previous, colors) {
	const count = geometry.attributes.position.count;
	if (colors?.length) {
		const size = colors.length === count * 4 ? 4 : 3;
		const array = new Float32Array(count * size).fill(1);
		const given = Float32Array.from(colors);
		array.set(given.length > array.length ? given.subarray(0, array.length) : given);
		geometry.setAttribute('color', new THREE.BufferAttribute(array, size));
		return;
	}
	const old = previous?.attributes?.color;
	if (!old) return;
	const array = new Float32Array(count * 3).fill(1);
	if (old.count === count) for (let i = 0; i < count; i++) array.set([old.getX(i), old.getY(i), old.getZ(i)], i * 3);
	geometry.setAttribute('color', new THREE.BufferAttribute(array, 3));
}

/**
 * M1: keep a TEXTURED mesh mapped across a geometry swap. Prefer the uvs the
 * edit computed; else carry the previous geometry's attribute over — exact
 * whenever the vertex count is unchanged (sculpt strokes, vertex drags, VR
 * grabs, stretch), clipped or zero-padded when an op grew/shrank the mesh
 * without tracking uvs (createFaceFromVerts). Never leaves a partial attribute:
 * three requires uv.count === position.count.
 * @param {any} geometry @param {any} previous @param {number[] | null} [uvs]
 */
export function preserveUVs(geometry, previous, uvs) {
	const count = geometry.attributes.position.count;
	if (uvs?.length) {
		const array = new Float32Array(count * 2);
		array.set(uvs.length > array.length ? uvs.slice(0, array.length) : uvs);
		geometry.setAttribute('uv', new THREE.BufferAttribute(array, 2));
		return;
	}
	const old = previous?.attributes?.uv;
	if (!old) return;
	// Read through the previous geometry's INDEX when it had one: several paths
	// snapshot INDEX-EXPANDED positions (weld, entering sculpt, create-face), so
	// the new vertex count is previous.index.count while the old uv attribute is
	// still in unique-vertex space. Without this a weld on an indexed mesh
	// zero-padded 12 of a box's 36 uvs.
	const index = previous.index;
	const expanded = index && count === index.count;
	const array = new Float32Array(count * 2);
	for (let i = 0; i < count; i++) {
		const j = expanded ? index.getX(i) : i;
		if (j >= old.count) continue; // grew past what we know — leave 0,0
		array[i * 2] = old.getX(j);
		array[i * 2 + 1] = old.getY(j);
	}
	geometry.setAttribute('uv', new THREE.BufferAttribute(array, 2));
}

/**
 * Numbers off the wire: a plain array (history replays), an ArrayBuffer (the
 * wire format) or a typed-array VIEW — binarypack may deliver a view into a
 * LARGER buffer, so slice the exact bytes (the assetShare gotcha).
 * @param {any} data
 */
function toFloats(data) {
	if (data instanceof ArrayBuffer) return new Float32Array(data);
	if (ArrayBuffer.isView(data))
		return new Float32Array(
			/** @type {any} */ (data).buffer.slice(
				/** @type {any} */ (data).byteOffset,
				/** @type {any} */ (data).byteOffset + /** @type {any} */ (data).byteLength
			)
		);
	// a list of numbers, never a bare number: `new Float32Array(n)` would allocate n floats
	if (!Array.isArray(data)) return new Float32Array(0);
	return new Float32Array(data);
}

/** @param {Float32Array} floats */
function wholeFiniteTriangles(floats) {
	if (floats.length % 9) return false;
	for (let i = 0; i < floats.length; i++) if (!Number.isFinite(floats[i])) return false;
	return true;
}

// Q10 (fw-mesh): how many times SOMEONE ELSE has swapped each object's geometry in this session. A `meshgeo`
// history step remembers the count it was made at; its undo / redo is refused with words when the count has moved,
// because replaying the step's snapshot would silently take the other person's later edit away (BUG-S4).
// Local only: kept beside the object (not in userData), never sent and never saved.
/** @type {WeakMap<object, number>} */
const peerEdits = new WeakMap();
/** @param {string} uuid @returns {number} */
export function peerMeshEdits(uuid) {
	const object = lookupEditable(uuid);
	return object ? (peerEdits.get(object) ?? 0) : 0;
}
// Q10 part 2: a revision stamp per mesh, so two commits of one mesh that cross on the wire end the same on every
// peer. A Lamport pair `{ n, by }`, session-local: by uuid (an arrival heal replaces the object), never in userData,
// never saved, never exported. Wire: `meshgeo.rev` (n of that state) + `meshgeo.on` (the author of the state it was
// built on); `object.revs { uuid: [n, by] }` on the handshake and on a heal. The AUTHOR is never a wire field: it is
// the link the message came on. Every receiver checks for itself, here, behind every gate of the dispatch.
export const REV_CEIL = 2 ** 31;
export const REV_AHEAD = 64;
/** how long the same words / the same notice / the same heal stay quiet for one mesh */
export const REV_QUIET_MS = 5000;
/** an author that is told "I hold a newer one" waits this long: a real newer commit still in flight lands meanwhile */
export const REV_NEWER_GRACE_MS = 2000;
const NO_REV = Object.freeze({ n: 0, by: '' });
/** @typedef {{ n: number, by: string }} MeshRev */
/** @type {Map<string, MeshRev>} */
let revs = new Map();
/** @type {Map<string, number>} `<kind>|<peer>|<uuid>` -> when it last went */
let quiet = new Map();
/** @param {string} uuid @returns {MeshRev} */
export const meshRev = (uuid) => revs.get(uuid) ?? NO_REV;
/** @param {string} uuid @param {number} n @param {string} by */
export function setMeshRev(uuid, n, by) {
	if (n > 0) revs.set(uuid, { n: Math.min(n, REV_CEIL), by });
	else revs.delete(uuid);
}
/** the object is gone (`delete`) @param {string} uuid */
export const dropMeshRev = (uuid) => void revs.delete(uuid);
/** the session is over */
export function clearMeshRevs() {
	revs.clear();
	quiet.clear();
}
/** test seam: another replica's table in the same process @param {Map<string, MeshRev>} [table] @returns {Map<string, MeshRev>} the one it replaced */
export function swapMeshRevs(table) {
	const previous = revs;
	revs = table ?? new Map();
	return previous;
}
/** @param {unknown} n */
export const validRev = (n) => Number.isSafeInteger(n) && /** @type {number} */ (n) >= 1 && /** @type {number} */ (n) <= REV_CEIL;
/** @param {unknown} by */
export const validRevBy = (by) => typeof by === 'string' && by.length <= 64;
/** once per `REV_QUIET_MS` per key @param {string} key @param {number} [now] */
function quietFor(key, now = Date.now()) {
	const last = quiet.get(key);
	if (last !== undefined && now - last < REV_QUIET_MS) return true;
	if (quiet.size > 4096) quiet.clear(); // bounded whatever a peer sends
	quiet.set(key, now);
	return false;
}
/**
 * What only the peer layer can do (peerHandler registers them; absent = nothing is sent):
 * - `me()`: this peer's id; - `newer(to, uuid, rev)`: tell the author of a dropped commit what we hold;
 * - `heal(to, uuid)`: the object as it is here, to one peer; - `toOld(msg)`: down the links without the `mr` cap.
 * - `replaced(uuid, words, name)`: my commit of that mesh was replaced by `name`'s (the agent recorder's log line).
 * @type {{ me: () => string, newer: ((to: string, uuid: string, rev: MeshRev) => void) | null, heal: ((to: string, uuid: string) => void) | null, toOld: ((msg: any) => void) | null, replaced: ((uuid: string, words: string, name: string) => void) | null, holder: ((uuid: string) => string | null) | null, timer: (fn: () => void, ms: number) => any }}
 */
export const meshRevHooks = {
	me: () => /** @type {any} */ (get(peers))?.peer?.id ?? '',
	newer: null,
	heal: null,
	toOld: null,
	replaced: null,
	/** who holds the object's lock right now, us included (null = nobody) */
	holder: (/** @type {string} */ uuid) => holderNow(uuid),
	timer: (fn, ms) => setTimeout(fn, ms)
};
/** the words of a crossing @param {string} from */
export const meshReplacedWords = (from) => `${nameOf(from)} changed this mesh at the same moment: their edit is kept, yours was replaced`;
/** @param {string} from */
export const meshKeptWords = (from) => `${nameOf(from)} edited this mesh at the same moment: your edit is kept`;
/** the last "yours was replaced", for the caller that made the commit (the AI's result line) @type {{ uuid: string, words: string, at: number } | null} */
let lastReplaced = null;
/** @param {string} uuid @param {number} [withinMs] @returns {string | null} */
export function meshReplacedNote(uuid, withinMs = 30000) {
	return lastReplaced && lastReplaced.uuid === uuid && Date.now() - lastReplaced.at <= withinMs ? lastReplaced.words : null;
}
/** counted, not shown: stale = commits dropped by the check, notices / heals = what the newer-one answer sent */
const stats = { stale: 0, notices: 0, heals: 0 };
/** diagnostics (and the suites) @returns {{ stale: number, notices: number, heals: number }} */
export const meshRevStats = () => ({ ...stats });
/** my last stamped commit, kept for the one re-send to older builds after a crossing I won @type {{ uuid: string, msg: any } | null} */
let lastCommit = null;

/**
 * Stamp MY commit of a mesh (meshCommit's `sendMeshGeo`, the one sender): n + 1 over what I hold, built on its author.
 * Left unstamped (and the table untouched) past the ceiling: that mesh is then in arrival order, as before the stamp.
 * @param {any} msg the `meshgeo` about to go out @param {string} me
 */
export function stampMeshCommit(msg, me) {
	const cur = meshRev(msg.uuid);
	if (!me || cur.n + 1 > REV_CEIL) return;
	msg.rev = cur.n + 1;
	msg.on = cur.by;
	setMeshRev(msg.uuid, cur.n + 1, me);
	lastCommit = { uuid: msg.uuid, msg };
	if (lastReplaced?.uuid === msg.uuid) lastReplaced = null; // a new commit of mine: the note was about the one before
}

/**
 * A peer's `meshgeo`: THE receive path (peerHandler). Higher n applies; equal n: the lower peer id wins (the lock
 * race's rule); lower or a repeat is dropped. An unstamped one (an older build), or one too far ahead, applies in
 * arrival order as before and counts as n + 1 by its sender. An applied one counts as someone else's edit (Q10 part 1).
 * @param {string} from the link it came on @param {{ rev?: any, on?: any } | null} stamp
 * @param {Parameters<typeof applyMeshGeo>} args @returns {boolean} applied
 */
export function receivePeerMeshGeo(from, stamp, ...args) {
	const uuid = args[0];
	const object = lookupEditable(uuid);
	if (!object) return false; // not here (yet): the object's own `revs` set the stamp when it lands
	const live = meshRev(uuid);
	const me = meshRevHooks.me();
	const rev = stamp?.rev;
	const take = () => {
		peerEdits.set(object, (peerEdits.get(object) ?? 0) + 1);
		applyMeshGeo(...args);
	};
	if (!(validRev(rev) && rev <= live.n + REV_AHEAD)) {
		take();
		setMeshRev(uuid, live.n + 1, from);
		return true;
	}
	// A crossing while one of the two HOLDS the mesh (an edit claim in "Lock only while editing"): the lock has
	// already decided it (the holder's gate refuses the other commit and heals its sender), so the stamp follows
	// the holder. Without that the side about to be healed was told "your edit is kept". Nobody holds it: the lower id.
	const holder = rev === live.n && from !== live.by ? (meshRevHooks.holder?.(uuid) ?? null) : null;
	const order = rev - live.n || (from === live.by ? 0 : holder === from ? 1 : holder && holder === live.by ? -1 : from < live.by ? 1 : -1);
	if (order <= 0) {
		stats.stale++;
		if (live.by === me && rev === live.n && from !== me && !quietFor(`kept|${from}|${uuid}`)) {
			showToast(meshKeptWords(from));
			// an older build that watched may hold the loser's mesh: my commit once more, down those links only
			const mine = lastCommit;
			if (mine && mine.uuid === uuid && mine.msg.rev === live.n) meshRevHooks.timer(() => meshRevHooks.toOld?.(mine.msg), 1000);
		}
		// "I hold a newer one": the author heals us if that state never reached it (a real crossing: it has it, nothing happens)
		if (!(rev === live.n && from === live.by) && !quietFor(`newer|${from}|${uuid}`)) {
			stats.notices++;
			meshRevHooks.newer?.(from, uuid, live);
		}
		return false;
	}
	const lost = live.by === me && from !== me && (rev === live.n || (rev === live.n + 1 && stamp?.on !== me));
	take();
	setMeshRev(uuid, rev, from);
	if (lost) {
		const words = meshReplacedWords(from);
		lastReplaced = { uuid, words, at: Date.now() };
		showToast(words);
		meshRevHooks.replaced?.(uuid, words, nameOf(from));
	}
	return true;
}
/** an unstamped peer `meshgeo` (an older build's) @param {Parameters<typeof applyMeshGeo>} args */
export function applyPeerMeshGeo(...args) {
	return receivePeerMeshGeo('peer', null, ...args);
}

/**
 * "I hold a newer one" from a peer that dropped a commit of ours. Only the author of the live state answers, only
 * when the state the peer names is above ours, and only after a grace: then the peer's copy and stamp are replaced
 * by ours (an arrival heal, which carries `revs`). A stamp walked up on ONE peer by targeted sends ends here.
 * @param {string} from @param {{ uuid?: any, rev?: any, by?: any }} data @returns {boolean} a heal is scheduled
 */
export function meshNewerNotice(from, data) {
	const uuid = data?.uuid;
	if (typeof uuid !== 'string' || !validRev(data.rev) || !validRevBy(data.by)) return false;
	const me = meshRevHooks.me();
	/** is the state the peer names above the one I hold, and is mine my own commit? */
	const behind = () => {
		const live = meshRev(uuid);
		return !!me && live.by === me && !!lookupEditable(uuid) && (data.rev - live.n || (data.by === me ? 0 : data.by < me ? 1 : -1)) > 0;
	};
	if (!behind() || quietFor(`heal|${from}|${uuid}`)) return false;
	meshRevHooks.timer(() => {
		if (!behind()) return;
		stats.heals++;
		meshRevHooks.heal?.(from, uuid);
	}, REV_NEWER_GRACE_MS);
	return true;
}

/** the uuids an `object` message carries (the glTF path's list, or the ObjectLoader JSON tree) @param {any} msg @returns {string[]} */
function objectMessageUuids(msg) {
	/** @type {string[]} */
	const out = [];
	if (Array.isArray(msg?.uuids)) for (const u of msg.uuids) if (typeof u === 'string') out.push(u);
	/** @param {any} node @param {number} depth */
	const walk = (node, depth) => {
		if (!node || typeof node !== 'object' || depth > 64) return;
		if (typeof node.uuid === 'string') out.push(node.uuid);
		if (Array.isArray(node.children)) for (const child of node.children) walk(child, depth + 1);
	};
	walk(msg?.element?.object, 0);
	return out;
}
/** which of `uuids` are objects of the scene right now: one walk of the scene, whatever the list's length @param {string[]} uuids @returns {Set<string>} */
function presentOf(uuids) {
	const want = new Set(uuids);
	/** @type {Set<string>} */
	const here = new Set();
	if (want.size) /** @type {any} */ (get(objectsGroup))?.traverse?.((/** @type {any} */ o) => void (want.has(o.uuid) && here.add(o.uuid)));
	return here;
}
/**
 * Before a peer's `object` is applied: which of its meshes are here already. A handshake does not replace those, so
 * `adoptObjectRevs` leaves them without its stamps. Null when there is nothing to look up (a heal replaces every one;
 * a message without `revs` sets none).
 * @param {any} msg @param {boolean} override @returns {Set<string> | null}
 */
export function heldBeforeObject(msg, override) {
	if (override || !msg?.revs || typeof msg.revs !== 'object') return null;
	return presentOf(objectMessageUuids(msg));
}
/**
 * `revs` for an outgoing `object`: the stamps of the meshes in it. A handshake names only n > 0 (none = no field, the
 * message is byte-identical to before); a heal (`override`) names every one, [0, ''] included, so the receiver's
 * stamp ends exactly ours.
 * @param {any} msg @returns {any} the same message
 */
export function withObjectRevs(msg) {
	if (msg?.type !== 'object') return msg;
	/** @type {Record<string, [number, string]>} */
	const out = {};
	let any = false;
	for (const uuid of objectMessageUuids(msg)) {
		const r = meshRev(uuid);
		if (r.n > 0 || msg.override) {
			out[uuid] = [r.n, r.by];
			any = true;
		}
	}
	if (any) msg.revs = out;
	return msg;
}
/**
 * An `object` was created or replaced from a peer's message: its stamps describe the geometry that message put here.
 * A heal sets them unconditionally (no stamp in it, an older build's: n + 1 by the sender); a handshake only where we
 * hold none (an object we already had was not replaced).
 * @param {any} msg @param {boolean} override @param {string} from
 * @param {Set<string> | null} [had] `heldBeforeObject(msg, override)`, taken before the apply
 */
export function adoptObjectRevs(msg, override, from, had = null) {
	const given = msg?.revs && typeof msg.revs === 'object' && !Array.isArray(msg.revs) ? msg.revs : null;
	if (!given && !override) return;
	const uuids = objectMessageUuids(msg);
	const here = presentOf(uuids);
	for (const uuid of uuids) {
		// a stamp is kept only for an object that is here (the table never outgrows the scene, whatever a message
		// names), and a handshake leaves a mesh that was here before it alone: that mesh was not replaced
		if (!here.has(uuid) || (!override && had?.has(uuid))) continue;
		const entry = given && Object.prototype.hasOwnProperty.call(given, uuid) ? given[uuid] : null;
		const ok = Array.isArray(entry) && validRevBy(entry[1]) && (validRev(entry[0]) || (entry[0] === 0 && entry[1] === ''));
		if (override) {
			if (ok) setMeshRev(uuid, entry[0], entry[1]);
			else setMeshRev(uuid, meshRev(uuid).n + 1, from);
		} else if (ok && !revs.has(uuid)) setMeshRev(uuid, entry[0], entry[1]);
	}
}
/** the words of a refused step @param {boolean} undoing */
export const staleMeshStepWords = (undoing) => (undoing ? 'Undo' : 'Redo') + ' skipped: someone else changed this mesh after your step';

/**
 * Swap an object's geometry to a positions snapshot (remote msg / undo replay).
 * @param {string} uuid @param {number[]} positions
 * @param {any[] | null} [groups] material groups for a multi-material mesh (15-G);
 *   omitted by the sculpt/vertex paths, which never change the vertex count
 * @param {any} [uvs] M1: texture coordinates, same three wire shapes as
 *   positions; omitted means "carry the previous attribute over"
 * @param {any} [faceCounts] P9 stored topology, CSR half one — one Int32 per face.
 *   Absent means "the sender did not author faces": the previous partition is CARRIED
 *   when it still fits the new mesh exactly and dropped otherwise (A7), which is what
 *   an older peer's positions-only message does too.
 * @param {any} [faceTris] P9 stored topology, CSR half two — the flat triangle run
 * @param {any} [colors] mcp-shapes: per-vertex colours (3 per vertex), same wire shapes as positions;
 *   omitted = carry the previous colours when the vertex count is unchanged (else white)
 * @param {any} [parts] 110-named-parts: `{names, bits}` (meshParts' state); omitted = carry when the triangle
 *   count is unchanged, else the parts are marked lost
 * @param {any} [edges] K9 edge marks (meshTopology `applyEdges`): undefined = carry when the triangle count is
 *   unchanged; null / an empty channel = none; `{at, val}` lists or the wire's buffers = these
 * @param {any} [normals] 111 deform-core-2: the normals to KEEP (3 per vertex, same wire shapes as positions; Apply of a
 *   deformation sends the bent source normals, so hard and smooth edges stay as they were). Absent, or not exactly
 *   one per vertex = recompute, as every mesh edit does (and as an older peer does with this message)
 */
export function applyMeshGeo(uuid, positions, groups, uvs, faceCounts, faceTris, colors, parts, edges, normals) {
	const object = lookupEditable(uuid); // A8: also finds the collider-edit proxy
	if (!object) return;
	const floats = toFloats(positions);
	// whole, finite triangles only (the validator refuses the rest off the wire; history replays are checked here)
	if (!wholeFiniteTriangles(floats)) return;
	const geometry = new THREE.BufferGeometry();
	geometry.setAttribute('position', new THREE.BufferAttribute(floats, 3));
	const previous = object.geometry;
	const smooth = smoothShaded(object);
	// 111 deform-core-2: normals the sender asked to keep win over every recompute below
	const kept = normals == null ? null : toFloats(normals);
	// 99 K5: a MOVE (same triangles, some corners elsewhere) updates only the touched normals, from the previous
	// geometry's — the live grab's own policy (triFrame.normalPlan), so a peer and an undo land the same normals as
	// the editor that made the move, authored normals elsewhere stay byte-identical, and a stroke on a dense mesh
	// skips the full recompute. Anything else recomputes in full, as before.
	// 111 deform-core-2: kept normals count as done (no incremental plan, no full recompute below)
	const keep = !!kept && kept.length > 0 && kept.length === floats.length;
	if (keep) geometry.setAttribute('normal', new THREE.BufferAttribute(/** @type {Float32Array} */ (kept), 3));
	const incremental = keep || incrementalNormals(geometry, previous, smooth);
	geometry.computeBoundingSphere();
	preserveMaterialGroups(geometry, previous, object, groups);
	preserveUVs(geometry, previous, uvs == null ? null : Array.from(toFloats(uvs)));
	preserveColors(geometry, previous, colors == null ? null : toFloats(colors));
	if (faceCounts != null && faceTris != null) applyFacesWire(geometry, faceCounts, faceTris);
	else if (!carryFaces(geometry, previous)) clearStoredFaces(geometry);
	if (!(parts != null && applyPartsState(geometry, parts))) carryParts(geometry, previous);
	applyEdges(geometry, previous, edges);
	// T-2 / M6 / K10: anything but a move recomputes in full with THE routine (smooth = averaged across
	// position-welded corners, split at sharp marks: every peer derives the same shading, nothing extra on the wire)
	if (!incremental) meshNormals(geometry, smooth);
	previous?.dispose?.();
	object.geometry = geometry;
	object.userData.faceEdited = true; // parametric Geometry rows disable (like vertexEdited)
	// if we're editing this object, re-derive working tris + faces (a remote
	// change or undo swapped the geometry out from under the session, 122)
	if (editSession.face.object === object) editHooks.faceSessionSwap?.(); // faceEdit registers it (a session implies it is loaded)
	// a live sculpt session's weld map is a cache over THIS geometry — rebuild
	// it after a remote stroke / undo swap (terrainSculpt imports us, so it registers
	// the hook at its module eval; rebuildSculptCaches picks the terrain OR mesh map)
	editHooks.sculptCacheRefresher?.(uuid, object);
	// D1: a live VERTEX session's handles are a cache over THIS geometry too —
	// rebuild them after an undo / remote commit. meshEdit registers the hook at
	// module eval (it imports us — a dynamic import back would be a SECOND module
	// instance under vite's ?t= HMR stamps, whose editingObject is always null).
	editHooks.vertexSessionRefresher?.(uuid);
	pokeScene();
}

/**
 * 99 K5: give `geometry` (positions only) the previous geometry's normals with only the moved corners' touched
 * normals recomputed — when it is a move: the same corner count on a plain non-indexed Float32 previous geometry
 * with normals, at most half of the corners moved. Returns false (the caller recomputes in full) otherwise.
 * @param {any} geometry @param {any} previous @param {boolean} smooth
 */
function incrementalNormals(geometry, previous, smooth) {
	const pos = previous?.attributes?.position;
	const normal = previous?.attributes?.normal;
	const next = geometry.attributes.position.array;
	if (!pos || !normal || previous.index || pos.isInterleavedBufferAttribute || normal.isInterleavedBufferAttribute) return false;
	if (!(pos.array instanceof Float32Array) || !(normal.array instanceof Float32Array)) return false;
	if (pos.array.length !== next.length || normal.array.length !== next.length || !next.length) return false;
	const moved = changedCorners(pos.array, next);
	if (moved.length * 2 > next.length / 3) return false;
	const normals = Float32Array.from(normal.array);
	geometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
	if (!moved.length) return true;
	const before = frameOfGeometry(previous);
	const plan = normalPlan(before, normals, moved, { smooth });
	if (!plan) return false;
	applyNormalPlan(frameOfGeometry(geometry), normals, plan);
	return true;
}

/**
 * K10: THE normals routine of a mesh edit. The session commit, a peer's or an undo's meshgeo and the vertex tools all
 * call it, so the editor and every peer draw the same picture by construction (BUG-S3). Flat: three's per-triangle
 * normals. Smooth: averaged across position-welded corners, split along the sides the K9 channel marks sharp.
 * Call it AFTER the geometry's `__edges` are in place.
 * @param {any} geometry @param {boolean} smooth
 */
export function meshNormals(geometry, smooth) {
	geometry.computeVertexNormals();
	if (smooth) smoothWeldedNormals(geometry);
}

/** the object's shading rule (terrain reads smooth; M6 makes it a per-object choice) @param {any} object */
export function smoothShaded(object) {
	return !!(object?.userData?.terrain || object?.userData?.shading === 'smooth');
}

/** @param {string} a @param {string} b */
const sideKey = (a, b) => (a < b ? a + '#' + b : b + '#' + a);

/**
 * K10: the welded sides marked sharp (bit 9 of the K9 channel), or null when none (the unmarked rule is unchanged).
 * @param {any} geometry @param {string[]} keys the welded position key of each corner
 */
function sharpSides(geometry, keys) {
	if (geometry.index) return null;
	const edges = readStoredEdges(geometry);
	if (!edges) return null;
	/** @type {Set<string>} */
	const set = new Set();
	for (let k = 0; k < edges.at.length; k++) {
		if (!(Number(edges.val[k]) & 0x200)) continue;
		const c = Number(edges.at[k]);
		const t = c - (c % 3);
		const d = t + ((c - t + 1) % 3);
		if (keys[c] !== undefined && keys[d] !== undefined) set.add(sideKey(keys[c], keys[d]));
	}
	return set.size ? set : null;
}

/**
 * K10: the corners at one welded position split into fans: two corners join when their triangles share a side
 * through this position that is not sharp. @param {number[]} indices @param {string[]} keys @param {Set<string>} sharp
 */
function fansOf(indices, keys, sharp) {
	const parent = indices.map((_, k) => k);
	/** @param {number} k */
	const find = (k) => {
		while (parent[k] !== k) k = parent[k] = parent[parent[k]];
		return k;
	};
	/** @type {Map<string, number>} */
	const seen = new Map();
	indices.forEach((i, k) => {
		const t = i - (i % 3);
		for (let j = t; j < t + 3; j++) {
			if (j === i || keys[j] === keys[i]) continue;
			const side = sideKey(keys[i], keys[j]);
			if (sharp.has(side)) continue;
			const other = seen.get(side);
			if (other === undefined) seen.set(side, k);
			else parent[find(k)] = find(other);
		}
	});
	/** @type {Map<number, number[]>} */
	const fans = new Map();
	indices.forEach((i, k) => {
		const r = find(k);
		let list = fans.get(r);
		if (!list) fans.set(r, (list = []));
		list.push(i);
	});
	return [...fans.values()];
}

/** Average normals across position-welded vertices of a NON-INDEXED geometry
 * (computeVertexNormals on split tris gives flat shading). K10: a side the K9 channel marks sharp splits the
 * average (each fan between sharp sides averages on its own); unmarked, the rule is byte-identical to before.
 * @param {any} geometry */
export function smoothWeldedNormals(geometry) {
	const position = geometry.attributes.position;
	const normal = geometry.attributes.normal;
	if (!position || !normal) return;
	/** @type {Map<string, number[]>} */
	const groups = new Map();
	/** @type {string[]} */
	const keys = new Array(position.count);
	for (let i = 0; i < position.count; i++) {
		const key =
			Math.round(position.getX(i) * 1e4) +
			'|' +
			Math.round(position.getY(i) * 1e4) +
			'|' +
			Math.round(position.getZ(i) * 1e4);
		keys[i] = key;
		let list = groups.get(key);
		if (!list) groups.set(key, (list = []));
		list.push(i);
	}
	const sharp = sharpSides(geometry, keys);
	const sum = new THREE.Vector3();
	for (const group of groups.values()) {
		if (group.length < 2) continue;
		for (const indices of sharp ? fansOf(group, keys, sharp) : [group]) {
			if (indices.length < 2) continue;
			sum.set(0, 0, 0);
			for (const i of indices) sum.add(new THREE.Vector3(normal.getX(i), normal.getY(i), normal.getZ(i)));
			sum.normalize();
			for (const i of indices) normal.setXYZ(i, sum.x, sum.y, sum.z);
		}
	}
	normal.needsUpdate = true;
}
