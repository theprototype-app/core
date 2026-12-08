// The size ceilings for geometry work, in ONE place.
//
// They used to be a single number — 45000 floats (~5k triangles) — copied into
// faceEdit, uvEditor, meshTopology and commandsHandler, and every one of them
// refused with "that edit is too large to sync". The number was chosen when a big
// plain-number array could blow binarypack's call stack; raw bytes fixed that, and
// nobody re-measured afterwards.
//
// MEASURED 2026-08-17, two real peers over the self-hosted signaling box, sending
// exactly what `broadcastMeshGeo` sends:
//
//   floats     verts       arrived   time
//   45 000     15 000      yes       0.8 s
//   360 000    120 000     yes       1.0 s
//   1 500 000  500 000     yes       1.7 s
//   3 000 000  1 000 000   yes       4.9 s   (12 MB of raw bytes)
//
// So the WIRE was never the limit — peerjs chunks binary internally and a 12 MB
// snapshot arrives intact. What large geometry actually costs is:
//
//  1. LIVE PREVIEW bandwidth. A gesture streams a preview ~5×/s; at 12 MB that is
//     60 MB/s and the session stops being interactive for everyone. This is the
//     limit that genuinely has to stay small — hence a SEPARATE, low ceiling for
//     previews. Above it the gesture still previews LOCALLY and still commits and
//     replicates at the end; peers simply see the result instead of the rehearsal.
//  2. UNDO MEMORY. A meshgeo entry holds a before AND an after array, so one 500k
//     vertex edit is ~12 MB of history. Fifty of those is a browser tab dying, which
//     is what `HISTORY_BYTES` bounds.
//  3. Commit latency, which is seconds at the top of the range — acceptable once,
//     not per frame. That is the same trade as (1).
//
// Imports NOTHING, deliberately: every consumer (faceEdit, uvEditor, meshTopology,
// commandsHandler, history) sits in a different corner of the import graph, and a
// leaf can be reached from all of them without closing a cycle.

/**
 * Ceiling for a COMMITTED geometry snapshot, in floats (3 per vertex).
 * 1.5M floats = 500k vertices ≈ 166k triangles — a dense imported GLB.
 *
 * R4 (2026-08-17) measured the LOCAL cost the wire table above does not cover,
 * on the same headless page:
 *
 *   vertices   commit    undo     redo
 *   50 000     8.9 ms    8.5 ms   7.3 ms
 *   150 000    42 ms     26 ms    22 ms
 *   500 000    66 ms     67 ms    83 ms
 *
 * At the ceiling that is a visible hitch — and it is a ONE-SHOT: a commit happens
 * when a gesture ENDS, never per frame (the per-frame costs are what
 * MAX_LIVE_PREVIEW and faceEdit's VR_FACE_CAP bound, and those were measured too).
 * ~80 ms once is worth being able to edit the model at all, so the ceiling stands.
 */
export const MAX_SNAPSHOT = 1_500_000;

/** Ceiling for a snapshot that is streamed as a LIVE PREVIEW during a gesture,
 * in floats. Deliberately the old MAX_SNAPSHOT: a mesh that used to be uneditable
 * is now editable, and what it gives up is only the rehearsal, not the result. */
export const MAX_LIVE_PREVIEW = 45_000;

/** Corner budget for the stored face partition — indices, not coordinates, so it
 * is counted separately. Scaled with MAX_SNAPSHOT (a snapshot at the ceiling has
 * ~500k corners; the headroom covers n-gon partitions). */
export const MAX_FACE_TRIS = 1_500_000;

/**
 * Total bytes of geometry snapshots the undo stack may hold. Beyond it the OLDEST
 * entry is dropped — losing the far end of the history, never the recent
 * steps a user is actually reaching for. Since the 141.17 follow-up it also counts
 * every other kind that can hold more than 64 KB (HELD_KINDS, create / delete).
 *
 * R5 (2026-08-17) VALIDATED the number instead of leaving it a guess. A snapshot
 * at the commit ceiling measures **11.4 MB** as a history entry (before AND after,
 * 1.5M floats each), and a deliberately heavy probe session — three ceiling-sized
 * commits plus five sealed mesh sessions — held 11 entries totalling 16 MB, i.e.
 * 6% of the budget. So 256 MB buys about 22 edits at the very top of the range and
 * effectively unlimited ordinary ones, which is the right shape: the cap exists to
 * stop a pathological session eating the tab, not to ration normal work.
 */
export const HISTORY_BYTES = 256 * 1024 * 1024;

/** Is this snapshot too large to COMMIT at all? @param {number} floats */
export function overSnapshotBudget(floats) {
	return floats > MAX_SNAPSHOT;
}

/** May a gesture of this size stream previews to peers? @param {number} floats */
export function previewReplicable(floats) {
	return floats <= MAX_LIVE_PREVIEW;
}

/** The message every refusal shows, so the ceiling is stated once — and stated as
 * a NUMBER, because "too large" with no figure leaves the user guessing whether
 * they are near it or nowhere close.
 * @param {number} floats @param {string} [noun] what was refused ('edit', 'bevel', …) */
export function tooLargeMessage(floats, noun = 'edit') {
	const verts = Math.round(floats / 3).toLocaleString();
	const max = Math.round(MAX_SNAPSHOT / 3).toLocaleString();
	return `That ${noun} is too large to sync — ${verts} vertices, and the limit is ${max}`;
}

/** Byte cost of one history entry — what `HISTORY_BYTES` counts: its geometry payload, plus (141.17 follow-up)
 * payloadBytes for a kind that holds a big non-geometry payload.
 * 99 K2: the bytes history really HOLDS. Every `meshgeo` producer records through the commit
 * service (faceEdit `commitMesh` / `recordMeshGeo`), which keeps typed arrays (`meshCommit.
 * compactMeshState`: Float32 positions / uvs / colours, the face partition as packed Int32, the
 * kernel's Int32 ID channels), so a typed array counts its `byteLength`. A plain number array is
 * counted as the Float32 it is stored as (4 bytes per element) — before K2 history kept such
 * arrays as they came, at 8 bytes per number in V8, and counted them at 4. A kind outside
 * HELD_KINDS without a geometry payload counts as 0 (a transform, a flag, a name).
 * @param {any} entry @param {WeakSet<object>} [seen] typed arrays already counted (historyBytes) */
export function entryBytes(entry, seen) {
	if (!entry) return 0;
	// a counted kind is walked whole (its own copy, once); reading its sides as geometry too would count a bare
	// array (a 'selection' list) twice
	let total = payloadBytes(entry);
	if (!counts(entry)) for (const side of [entry.before, entry.after]) total += stateBytes(side, seen);
	// an aibatch/composite holds its own children
	if (Array.isArray(entry.entries)) for (const child of entry.entries) total += entryBytes(child, seen);
	return total;
}

/**
 * 141.17 follow-up (claude:9): a geometry entry is not the only big one. A `material` entry can carry up to a
 * snapshot cap's worth of image data (SNAPSHOT_LIMIT, 5 MB; a slot or preset step's two whole payloads, uncapped),
 * a 'create' / 'delete' entry a serialized object of the same size, and the kinds below a file, a picture, a pixel
 * map or a whole document. Counting only geometry let fifty of those sit in history uncounted. Every kind whose
 * payload can pass 64 KB is counted (the list and the worst size of each: the PR of this change), so its entries are
 * evicted oldest first exactly as geometry entries are. 'modelreplace' and 'importswap' already state their trees'
 * bytes as `positions.byteLength` (stateBytes); 'meshgeo' / 'verts' are the geometry above.
 */
export const HELD_KINDS = new Set([
	'material', // type switch (two whole materials + their pictures), slots / presets (two payloads), paint (two data URLs)
	'materialmaps', // a map slot's data URL per side
	'prefabsync', // every instance's serialized object, before and after
	'selection', // index / edge-key lists (select-all on a dense mesh)
	'terrainSplat', // the RGBA splat map per side (Uint8Array, up to 512^2 x 4)
	'terrainScatter', // the scatter block (base64 instance records + overrides)
	'rigbytes', // the whole rigged file per side (ArrayBuffer)
	'animimport', // the whole imported file (ArrayBuffer)
	'shadergraph', // the shader document (code stages up to 64 KB each)
	'graphjson', // a whole flow document per side
	'flowgraph', // a deleted flow document
	'flownodes', // the nodes / edges a step touched
	'flowreplace', // a flow document per target
	'vectorbake', // the vector record (up to 4000 path nodes)
	'geometry', // a parametric record (the vector gtype: as vectorbake)
	'annotation', // a note with its replies
	'anim', // an object's whole keyframe set per side
	'bake', // the bake record (rects for up to 4000 objects)
	'transformSet', // one transform per object of a large selection
	'seq', // a sequence document (tracks / keys uncapped)
	'hud', // a HUD document
	'game', // the game state document
	'animGraph', // an animation state graph
	'scenepaths' // the scene's path set
]);

/** @type {Map<string, (entry: any) => number>} a kind with a cheaper exact count than walking it */
const payloadSizers = new Map();

/** Count a kind's entries with `sizer` (registered, never imported: this module imports nothing).
 * @param {string} kind @param {(entry: any) => number} sizer */
export function registerPayloadBytes(kind, sizer) {
	payloadSizers.set(kind, sizer);
}

/**
 * Bytes a history value holds, walked: a string counts its length (JSON / base64 / data URLs: one byte per char in
 * V8), a number 4 (as arrayBytes counts a plain array), a key its length, a typed array or ArrayBuffer its byteLength, a THREE tree / geometry its buffers.
 * What the entry only REFERENCES from the live scene counts 0: a texture, its TextureSource or a material (a held map
 * of a type switch over the cap), like a typed array two geometry steps share. Each object is counted once per walk.
 * @param {any} root @returns {number}
 */
export function heldBytes(root) {
	let total = 0;
	const seen = new Set();
	const stack = [root];
	let budget = 2_000_000; // a walk never runs away (a value that reaches far more than history should hold)
	while (stack.length && budget-- > 0) {
		const value = stack.pop();
		if (typeof value === 'string') total += value.length;
		else if (typeof value === 'number') total += 4; // as arrayBytes: a small-int / Float32-sized slot
		if (!value || typeof value !== 'object' || seen.has(value)) continue;
		seen.add(value);
		if (value instanceof ArrayBuffer || ArrayBuffer.isView(value)) total += value.byteLength;
		else if (value.isTexture || value.isTextureSource || value.isMaterial) continue;
		else if (value.isObject3D) value.traverse?.((/** @type {any} */ o) => o.geometry && stack.push(o.geometry));
		else if (value.isBufferGeometry) {
			if (value.index) stack.push(value.index.array);
			for (const attribute of Object.values(value.attributes ?? {})) stack.push(attribute?.array);
		} else if (value instanceof Map || value instanceof Set) for (const item of value.values()) stack.push(item);
		else if (Array.isArray(value)) for (const item of value) stack.push(item);
		else
			for (const key of Object.keys(value)) {
				total += key.length;
				stack.push(value[key]);
			}
	}
	return total;
}

/** A measured size per entry: a payload can be megabytes, and historyBytes walks the whole stack on every record
 * (and again per eviction). An entry whose payload changes in place (a gesture fold, a 'delete' entry's snapshot
 * refresh) says so with forgetPayloadBytes. @type {WeakMap<object, number>} */
const measured = new WeakMap();

/** @param {any} entry */
export function forgetPayloadBytes(entry) {
	if (entry && typeof entry === 'object') measured.delete(entry);
}

/** @param {any} entry */
const counts = (entry) => HELD_KINDS.has(entry?.kind) || payloadSizers.has(entry?.kind);

/** What one entry holds beyond its geometry arrays (0 for a kind that holds nothing big). @param {any} entry */
export function payloadBytes(entry) {
	if (!counts(entry)) return 0;
	const sizer = payloadSizers.get(entry.kind);
	let bytes = measured.get(entry);
	if (bytes === undefined) {
		try {
			bytes = Math.max(0, Number(sizer ? sizer(entry) : heldBytes(entry)) || 0);
		} catch {
			bytes = 0;
		}
		measured.set(entry, bytes);
	}
	return bytes;
}

/**
 * 99 K3: what a whole undo stack holds. A typed array two states share BY REFERENCE is held once,
 * so it is counted once — the kernel's ID channels are shared between steps that do not change
 * the topology (meshCommit `shareIds`), and a positions-only edit then costs its positions alone.
 * @param {any[]} entries @returns {number}
 */
export function historyBytes(entries) {
	const seen = new WeakSet();
	let total = 0;
	for (const entry of entries) total += entryBytes(entry, seen);
	return total;
}

/** @param {any} value @param {WeakSet<object>} [seen] typed arrays already counted */
function arrayBytes(value, seen) {
	if (Array.isArray(value)) return value.length * 4;
	if (!value?.byteLength) return 0;
	if (seen && ArrayBuffer.isView(value)) {
		if (seen.has(value)) return 0;
		seen.add(value);
	}
	return value.byteLength;
}

/** @param {any} state @param {WeakSet<object>} [seen] */
function stateBytes(state, seen) {
	if (!state) return 0;
	if (Array.isArray(state) || ArrayBuffer.isView(state)) return arrayBytes(state, seen); // a bare positions array
	if (typeof state !== 'object') return 0;
	let total = 0;
	for (const key of ['positions', 'uvs', 'colors', 'normals', 'faceTris', 'faceCounts']) total += arrayBytes(state[key], seen);
	if (Array.isArray(state.faces))
		for (const face of state.faces) total += (face?.length ?? 0) * 4;
	if (state.ids) total += arrayBytes(state.ids.cornerVertex, seen) + arrayBytes(state.ids.triFace, seen);
	return total;
}

// --- mesh-undo-agents: ONE STACK, SEVERAL ACTORS ---------------------------------------------------------------
// A tab's undo stack is shared by the person at it and by every AI app connected to it (the connector runs in the
// person's tab), and an agent edits faster than a person: twenty edits of a 100,000-triangle mesh are 300 MB of
// steps in a minute. Dropping "the oldest step" then drops SOMEONE ELSE's: the person's own Ctrl+Z, or the other
// app's undo_last, emptied by a flood they had no part in. So both limits (the step count and HISTORY_BYTES) are
// shared fairly: when the stack is over, the step that goes is the oldest one of whoever holds the MOST. An actor
// under an equal share is never touched by another's flood (the largest holder is always over the equal share when
// the whole is over the limit), and a stack with one actor behaves as it always did: oldest first.

/** who a step belongs to: `actor` (an agent call's own owner, e.g. "connector:g_1"), else `by` (107b H1), else the person
 * @param {any} entry @returns {string} */
export const stepActor = (entry) => String(entry?.actor ?? entry?.by ?? 'you');

/**
 * Fit an undo stack into its two limits. Never drops the newest step (an undo that cannot undo the thing just done
 * would be worse than the memory). Count: a disposable 'selection' goes first (a click-heavy mesh session must not
 * push a geometry step off), then the oldest step of the actor with the most steps. Bytes: the oldest step THAT HOLDS
 * BYTES of the actor holding the most bytes (dropping a rename frees nothing).
 * @param {any[]} stack oldest first; not changed
 * @param {number} limit the most steps
 * @param {number} [budget] the most bytes (historyBytes)
 * @returns {{next: any[], dropped: any[]}} `next` is `stack` itself when nothing was dropped
 */
export function fitHistory(stack, limit, budget = HISTORY_BYTES) {
	if (stack.length <= limit && (stack.length <= 1 || historyBytes(stack) <= budget)) return { next: stack, dropped: [] };
	const next = [...stack];
	/** @type {any[]} */
	const dropped = [];
	const newest = next[next.length - 1];
	/** the actor with the most of `measure` among those with a step that may go; its oldest such step's index, or -1
	 * @param {(entries: any[]) => number} measure @param {(entry: any) => boolean} mayGo */
	const pick = (measure, mayGo) => {
		/** @type {Map<string, any[]>} */
		const groups = new Map();
		for (const e of next) {
			const key = stepActor(e);
			const list = groups.get(key);
			if (list) list.push(e);
			else groups.set(key, [e]);
		}
		let best = -1;
		let most = -1;
		for (const list of groups.values()) {
			const first = list.find((e) => e !== newest && mayGo(e));
			if (!first) continue;
			const size = measure(list);
			// a tie goes to whoever's candidate is older (Map order = first appearance, so `>` keeps the earlier group)
			if (size > most) {
				most = size;
				best = next.indexOf(first);
			}
		}
		return best;
	};
	while (next.length > limit) {
		let at = next.findIndex((e) => e.kind === 'selection' && e !== newest);
		if (at < 0) at = pick((list) => list.length, () => true);
		if (at < 0) break;
		dropped.push(...next.splice(at, 1));
	}
	while (next.length > 1 && historyBytes(next) > budget) {
		const at = pick(historyBytes, (e) => entryBytes(e) > 0);
		if (at < 0) break;
		dropped.push(...next.splice(at, 1));
	}
	return { next, dropped };
}
