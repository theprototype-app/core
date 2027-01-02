import * as THREE from 'three';
import { writable, get } from 'svelte/store';
import {
	objectsGroup,
	selectedObject,
	globalCamera,
	globalScene,
	orbitControls,
	isVRMode,
	isLocked,
	cameraClaim
} from '../stores/sceneStore';
import {
	peers,
	username,
	showToast,
	showInfoToast,
	dismissToastById,
	specatorMode,
	anyModalOpen
} from '../stores/appStore';
import { registerAnnotationsPersistence, markAnnotationsDirty } from './autosave';
import { flyTo } from './objectActions';
import { safeStorage } from './safeStorage';
import { normalizeReplies, mergeReplies, normalizeResolved, noteFilterOf, notePointInRange } from './noteReplies';
import { isSafeCssValue } from './loadGuardCore.js';
import { retryUntilOpen } from './netBackoff.js';
import { applyInfoPointFields } from './infoPoints.js'; // 102b-play: info points for visitors (a leaf)
import { normalizeNoteMarks } from './noteMarks.js'; // ai-marks: a note's drawing (a leaf)
import { sendToPeer } from './wire/send.js';
import { sessionNow } from './sessionClock.js';

// Synced note pins on objects. Offsets are object-local so pins follow their
// object; one note per pin. Replication mirrors the flow-graph pattern:
// live CRUD messages + a full-state reply on the connection handshake.

/** @type {import('svelte/store').Writable<{id: string, objectUuid: string, objectName: string, offset: number[], text: string, author: string, authorKey: string, ts: number, name: string, color: string, label: string, shape: string, camera: {position: number[], target: number[]} | null, follow: boolean, replies?: any[], resolved?: {by: string, ts: number}, changedAt?: number}[]>} */
export const annotations = writable([]);
/** popover state: { id, mode:'view'|'edit' } for an existing note, { draft: {...} } for a new one, or null */
/** @type {import('svelte/store').Writable<any>} */
export const activeAnnotation = writable(null);
/** the THREE group holding pin meshes, registered by AnnotationPins.svelte */
/** @type {import('svelte/store').Writable<any>} */
export const pinsGroup = writable(null);

/**
 * V3: per-frame screen positions for the DOM marker layer, published from INSIDE
 * threlte's frame scheduler (AnnotationPins.svelte) so the badge is derived from
 * the very camera pose that rendered the frame. A separate `requestAnimationFrame`
 * loop is one frame off whenever it happens to run before the scheduler tick —
 * that was the marker "jiggle" while orbiting, and why it disappeared after an
 * XR session (entering VR re-registers threlte's loop, flipping the order).
 * LOCAL and transient — never replicated, never persisted.
 * @type {import('svelte/store').Writable<any[]>}
 */
export const noteMarkers = writable([]);

/** H3: LOCAL pref — pins visible in the viewport (not replicated) */
export const showNotePins = writable(
	typeof localStorage === 'undefined' || safeStorage.getItem('showNotePins') !== 'false'
);
if (typeof localStorage !== 'undefined')
	showNotePins.subscribe((value) => safeStorage.setItem('showNotePins', String(value)));

/** review-mode (a): LOCAL pref — which notes the Notes drawer lists and the scene pins: all | open | resolved (the
 * editor only: the play app's visitor filter, notePinFilter, ignores it). Not replicated. */
export const noteStatusFilter = writable(
	noteFilterOf(typeof localStorage === 'undefined' ? 'all' : safeStorage.getItem('noteStatusFilter'))
);
if (typeof localStorage !== 'undefined')
	noteStatusFilter.subscribe((value) => safeStorage.setItem('noteStatusFilter', value));

/** H9: pin shapes (replicated per note; 'round' = the historical pin) */
export const NOTE_SHAPES = ['round', 'star', 'square'];

/** H1/H4: the fixed pin palette (amber first = the historical pin color) */
export const NOTE_COLORS = [
	'#f59e0b',
	'#ef4444',
	'#ec4899',
	'#a855f7',
	'#3b82f6',
	'#22d3ee',
	'#22c55e',
	'#a3e635'
];
export const DEFAULT_NOTE_COLOR = NOTE_COLORS[0];

const tempVector = new THREE.Vector3();

/** A stored camera pose is only usable if BOTH vectors survived @param {any} pose */
function validCameraPose(pose) {
	/** @param {any} v */
	const ok = (v) =>
		Array.isArray(v) && v.length === 3 && v.every((/** @type {any} */ n) => Number.isFinite(n));
	return pose && ok(pose.position) && ok(pose.target)
		? { position: [...pose.position], target: [...pose.target] }
		: null;
}

/**
 * H1: ONE boundary normalizer. `text` stays the description (replication,
 * autosave, sessions and the e2e suites all carry it); v2 adds optional
 * name/color/label, so payloads from old autosaves, .tpscene sessions and
 * old-version peers load with defaults for free.
 * @param {any} a
 */
export function normalizeAnnotation(a) {
	const out = {
		...a,
		text: typeof a?.text === 'string' ? a.text : '',
		name: typeof a?.name === 'string' ? a.name : '',
		// rendered into style attributes: a colour, never something that could load an address
		color: typeof a?.color === 'string' && a.color && isSafeCssValue(a.color) ? a.color : DEFAULT_NOTE_COLOR,
		label: typeof a?.label === 'string' ? a.label : '',
		shape: NOTE_SHAPES.includes(a?.shape) ? a.shape : 'round',
		// H11: an authored FRAMING for the note (replicated). Opening flies here
		// instead of the generic 4m approach, and a follow session then keeps this
		// offset live as the object moves.
		camera: validCameraPose(a?.camera),
		// H11: author hint — "start following the pin when this note is opened".
		// The follow SESSION itself is per-viewer and local; this only auto-starts it.
		follow: a?.follow === true,
		// H10: who wrote it — `author` is the DISPLAY name at save time, `authorKey`
		// is the writer's stable device key (only they can match it)
		authorKey: typeof a?.authorKey === 'string' ? a.authorKey : '',
		// H12: fixed NAME of a SCENE-ROOT anchor (env rig / module content). Those
		// objects are rebuilt with fresh uuids every boot, so the uuid alone can't
		// survive a reload — the sweep re-keys by name instead of pruning.
		objectName: typeof a?.objectName === 'string' ? a.objectName : ''
	};
	// 37 R16: threaded replies — present only when there are some, so a note nobody answered
	// is byte-identical to before (and an older peer just carries the field along)
	// when the note itself last changed (session time); absent on a note from before notes had one
	if (!Number.isFinite(out.changedAt)) delete out.changedAt;
	const replies = normalizeReplies(a?.replies);
	if (replies.length) out.replies = replies;
	else delete out.replies;
	// review-mode (a): Resolved = {by, ts}, present only when resolved (an old save / old peer's copy loads as Open)
	// ai-marks: a drawing among the objects (arrows, rings, paths), present only when there is one; a wrong mark from a
	// save or a peer is dropped, never drawn (noteMarks.normalizeNoteMarks)
	const marks = normalizeNoteMarks(a?.marks);
	if (marks.length) out.marks = marks;
	else delete out.marks;
	const resolved = normalizeResolved(a?.resolved);
	if (resolved) out.resolved = resolved;
	else delete out.resolved;
	// 102b-play: an INFO POINT — shown to visitors in the play app, with one picture. Both
	// present only when set, so every other note is byte-identical to before
	return applyInfoPointFields(out, a);
}

/** 102b-play: which notes get a pin here — null = all (the editor); the play app sets a filter
 * (visitor notes only), and the pins layer and its click path both read it.
 * @type {import('svelte/store').Writable<((note: any) => boolean) | null>} */
export const notePinFilter = writable(null);

// 37 R16: the reply rules are a zero-import leaf (vitest: tests/unit/noteReplies.test.js)
export { MAX_REPLIES, normalizeReplies, mergeReplies } from './noteReplies';
export { checkNoteMarks, mapMarkPoints, NOTE_MARKS_MAX } from './noteMarks';

// --- H9 color math (sRGB bytes, never through THREE.Color: round-tripping a hex
// through the LINEAR working space re-darkens it — the documented trap) --------

/** @param {string} hex @returns {[number, number, number]} */
function rgbOf(hex) {
	const clean = (hex || '').replace('#', '');
	const full =
		clean.length === 3
			? clean
					.split('')
					.map((c) => c + c)
					.join('')
			: clean;
	const value = parseInt(full || '000000', 16);
	return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
}

/** A darker shade of `hex` — the pin's border ring @param {string} hex @param {number=} factor */
export function shadeHex(hex, factor = 0.55) {
	const [r, g, b] = rgbOf(hex);
	/** @param {number} v */
	const to = (v) => Math.max(0, Math.min(255, Math.round(v * factor)));
	return '#' + [to(r), to(g), to(b)].map((v) => v.toString(16).padStart(2, '0')).join('');
}

/** `hex` as an rgba() string — an occluded marker fades its FILL, not its text
 * @param {string} hex @param {number} alpha */
export function rgbaOf(hex, alpha) {
	const [r, g, b] = rgbOf(hex);
	return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

/**
 * Readable ink for a pin of this fill color — the classic YIQ brightness split
 * at 0.5 (black on amber/green/lime/cyan, white on blue/red/pink/violet).
 * @param {string} hex
 */
export function contrastOn(hex) {
	const [r, g, b] = rgbOf(hex);
	const brightness = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
	return brightness > 0.5 ? '#1c1917' : '#f8fafc';
}

// --- H10 author identity ------------------------------------------------------

const AUTHOR_KEY = 'noteAuthorKey';
/** @type {string} */
let authorKeyCache = '';

/**
 * A stable per-DEVICE key for "notes I wrote". Peer ids are re-issued on every
 * reconnect and nicknames change, so neither can answer "is this mine?" across a
 * rename or a reload — this can. It rides the note (replicated, meaningless to
 * anyone else) purely so WE can render 'Me' and re-stamp our own display name.
 */
export function myAuthorKey() {
	if (authorKeyCache) return authorKeyCache;
	try {
		const stored = safeStorage.getItem(AUTHOR_KEY);
		authorKeyCache = stored || crypto.randomUUID();
		if (!stored) safeStorage.setItem(AUTHOR_KEY, authorKeyCache);
	} catch {
		authorKeyCache = 'local';
	}
	return authorKeyCache;
}

/** Our own display name at THIS moment (stored on notes we create) */
export function myAuthorName() {
	/** @type {any} */
	const peer = get(peers);
	return (get(username) || '').trim() || peer?.peer?.id || 'anonymous';
}

/** Legacy identity check for notes with no authorKey @param {string} author */
export function isMyAuthor(author) {
	const value = (author || '').trim();
	if (!value) return false;
	/** @type {any} */
	const peer = get(peers);
	const nickname = (get(username) || '').trim();
	return (!!nickname && value === nickname) || (!!peer?.peer?.id && value === peer.peer.id);
}

/** Did WE write this note? @param {any} a */
export function isMyNote(a) {
	if (!a) return false;
	if (a.authorKey) return a.authorKey === myAuthorKey();
	return isMyAuthor(a.author); // pre-authorKey notes fall back to name/peer-id
}

/**
 * H10: 'Me' is a DISPLAY-only convenience. The stored author is always a real
 * nickname (or peer id), so a saved .tpscene/autosave shows the owner's name to
 * everyone else. @param {any} a
 */
export function displayAuthor(a) {
	const author = (a?.author || '').trim();
	if (!author) return 'peer';
	return isMyNote(a) ? 'Me' : author;
}

/** 1-based GLOBAL index — MUST match the in-scene pin numbering @param {string} id */
export function noteNumber(id) {
	return get(annotations).findIndex((a) => a.id === id) + 1;
}

/** a note's LABEL group key — the notes drawer's grouping ('General' when unlabelled) @param {any} a */
export function noteGroupKey(a) {
	return (a?.label || '').trim() || 'General';
}

/**
 * 41 G12 — where an open note sits among ALL the notes, and its neighbours: the note card's ‹ ›
 * walk in GLOBAL pin order (the numbers on the pins), WRAPPING — whatever the card was opened
 * from (the Notes drawer, a pin in the scene, an object's menu). Pure over the list it is given.
 * @param {any[]} list the annotations (pin order) @param {string} id
 * @returns {{ids: string[], index: number, prev: string|null, next: string|null}}
 */
export function noteWalk(list, id) {
	const ids = list.map((a) => a.id);
	const index = ids.indexOf(id);
	if (index < 0 || ids.length < 2) return { ids, index, prev: null, next: null };
	return { ids, index, prev: ids[(index - 1 + ids.length) % ids.length], next: ids[(index + 1) % ids.length] };
}

/** Row/card title: explicit name, else a trimmed description, else "Note n" @param {any} a */
export function displayName(a) {
	if (!a) return '';
	const name = (a.name || '').trim();
	if (name) return name;
	const text = (a.text || '').trim().replace(/\s+/g, ' ');
	if (text) return text.length > 40 ? text.slice(0, 40) + '…' : text;
	const n = noteNumber(a.id);
	return 'Note ' + (n > 0 ? n : '');
}

/**
 * review-mode (c): a note at a POINT in the scene, on no object, hangs on the scene's objects group under this fixed
 * id (the group's own uuid differs per page and per boot). Its offset is then a scene position.
 */
export const SCENE_NOTE_ANCHOR = 'scene';

export { NOTE_RANGE_M, notePointInRange } from './noteReplies';

/** @param {string} uuid */
function objectOf(uuid) {
	if (uuid === SCENE_NOTE_ANCHOR) return get(objectsGroup) ?? null;
	// system/environment objects live at the scene root (annotatable per 87)
	return (
		get(objectsGroup)?.getObjectByProperty('uuid', uuid) ??
		get(globalScene)?.getObjectByProperty('uuid', uuid)
	);
}

/**
 * The object a note hangs on (objectsGroup OR the scene root). Exported so the
 * marker overlay can resolve owners on its own schedule instead of walking the
 * whole scene per note per frame. @param {string} uuid
 */
export function annotationOwner(uuid) {
	return objectOf(uuid) ?? null;
}

/** @param {any} data */
function broadcast(data) {
	/** @type {any} */
	const peer = get(peers);
	if (peer) peer.send(data);
}

// 37 R16: note edits UNDO. The 'annotation' history kind lives in noteHistory.js (its body
// registers the kind, and this module sits in the history family's import graph through
// objectActions — so it is reached by a PRIMED dynamic import, the TDZ-cycle rule).
/** @type {any} */
let noteHistory = null;
if (typeof window !== 'undefined') import('./noteHistory').then((m) => (noteHistory = m)).catch(() => {});

/** 107b-small (S1): the note-undo module, loaded NOW — a tool's note write right after boot (or outside a browser) is
 * one undo step too, not only once the primed import above has settled */
export async function loadNoteHistory() {
	noteHistory ??= await import('./noteHistory');
	return noteHistory;
}

/** notes removed here or by a peer: id -> when (session time), so an older copy does not bring one back @type {Map<string, number>} */
const removedNotes = new Map();
const REMOVED_KEPT = 500;
/** @param {string} id @param {number} at */
function noteRemoved(id, at) {
	removedNotes.delete(id);
	removedNotes.set(id, at);
	if (removedNotes.size > REMOVED_KEPT) removedNotes.delete(/** @type {string} */ (removedNotes.keys().next().value));
}
/** The scene is wiped (a Clear, or another scene is opened): no notes, and its removals say nothing about the next ones. */
export function clearNotes() {
	removedNotes.clear();
	annotations.set([]);
}

/** what a person wrote in a note, without its thread (replies have stamps of their own) and its stamp; key order free
 * @param {any} note */
function noteBody(note) {
	const { replies: _r, changedAt: _c, ...body } = note;
	return JSON.stringify(Object.keys(body).sort().map((k) => [k, body[k]]));
}

/** Create/update locally and replicate @param {any} annotation */
export function setAnnotation(annotation) {
	const normalized = normalizeAnnotation(annotation);
	const before = get(annotations).find((a) => a.id === normalized.id) ?? null;
	// a reply alone is no change of the note's words: it must not outrank somebody who rewrote them meanwhile
	normalized.changedAt = before && noteBody(before) === noteBody(normalized)
		? before.changedAt ?? 0
		: Math.max(sessionNow(), (before?.changedAt ?? 0) + 1, (removedNotes.get(normalized.id) ?? 0) + 1);
	removedNotes.delete(normalized.id);
	noteHistory?.recordNoteChange(before, normalized);
	annotations.update((list) => {
		const index = list.findIndex((a) => a.id === normalized.id);
		if (index >= 0) {
			const next = [...list];
			next[index] = normalized;
			return next;
		}
		return [...list, normalized];
	});
	broadcast({ type: 'annotation', op: 'set', annotation: normalized });
}

/**
 * 37 R25: send every note we hold to the room (one ordinary `set` each). A session load
 * restores notes LOCALLY only; the Undo after Clear scene must put them back on every peer
 * the Clear removed them from, so it calls this after the load.
 */
export function broadcastAllAnnotations() {
	for (const annotation of get(annotations)) broadcast({ type: 'annotation', op: 'set', annotation });
}

/** @param {string} id */
export function deleteAnnotation(id) {
	const before = get(annotations).find((a) => a.id === id) ?? null;
	const at = Math.max(sessionNow(), (before?.changedAt ?? 0) + 1);
	noteRemoved(id, at);
	noteHistory?.recordNoteChange(before, null);
	annotations.update((list) => list.filter((a) => a.id !== id));
	broadcast({ type: 'annotation', op: 'delete', annotation: { id }, at });
	activeAnnotation.update((active) => (active?.id === id ? null : active));
	if (get(followingNote)?.id === id) stopNoteFollow(); // H11: nothing left to ride
	visitedNote.update((v) => (v === id ? '' : v));
}

/**
 * Remote CRUD: the newest change of a note wins on every page, whatever order they arrive in. A change with no stamp
 * comes from an older build and applies as it always did.
 * @param {any} data @returns {boolean} false = refused, because the note was removed here later than that
 */
export function applyAnnotation(data) {
	if (data.op === 'delete') {
		const id = data.annotation.id;
		const at = Number.isFinite(data.at) ? data.at : sessionNow();
		if ((get(annotations).find((a) => a.id === id)?.changedAt ?? 0) > at) return true; // rewritten after it was removed there
		noteRemoved(id, Math.max(at, removedNotes.get(id) ?? 0));
		annotations.update((list) => list.filter((a) => a.id !== data.annotation.id));
		activeAnnotation.update((active) => (active?.id === data.annotation.id ? null : active));
		if (get(followingNote)?.id === data.annotation.id) stopNoteFollow();
	} else {
		const normalized = normalizeAnnotation(data.annotation);
		// a scene-anchored note's offset is a scene position: one beyond the range is refused on receive
		if (normalized.objectUuid === SCENE_NOTE_ANCHOR && !notePointInRange(normalized.offset)) return true;
		const at = normalized.changedAt;
		if (at !== undefined && (removedNotes.get(normalized.id) ?? -1) >= at) return false;
		removedNotes.delete(normalized.id);
		annotations.update((list) => {
			const index = list.findIndex((a) => a.id === normalized.id);
			if (index >= 0) {
				const next = [...list];
				// 37 R16: the note's own fields are latest-wins (the whole document), but the
				// REPLIES merge per reply — two people answering at once must both survive
				const mine = list[index];
				const replies = mergeReplies(mine.replies, normalized.replies);
				const mineAt = mine.changedAt ?? 0;
				// at the same moment: the same one of the two on every page
				const keep = at !== undefined && (mineAt > at || (mineAt === at && noteBody(mine) > noteBody(normalized)));
				const note = keep ? mine : normalized;
				next[index] = replies.length ? { ...note, replies } : note;
				return next;
			}
			return [...list, normalized];
		});
	}
	return true;
}

/**
 * 37 R16: answer a note. Anyone in the session may reply; the reply rides the note (one
 * ordinary `annotation` set, merged per reply on arrival) and is ONE undo step.
 * @param {string} noteId @param {string} text @returns {string | null} the reply id
 */
export function addReply(noteId, text) {
	const body = String(text ?? '').trim().slice(0, 2000);
	const note = get(annotations).find((a) => a.id === noteId);
	if (!body || !note) return null;
	const now = Date.now();
	const reply = { id: crypto.randomUUID(), text: body, author: myAuthorName(), authorKey: myAuthorKey(), ts: now, at: now };
	setAnnotation({ ...note, replies: [...(note.replies ?? []), reply] });
	return reply.id;
}

/**
 * review-mode (a): resolve or reopen a note's thread. Anyone who may answer it may (as a reply); it rides the note's
 * ordinary `annotation` set and is ONE undo step. @param {string} noteId @param {boolean} resolved
 * @param {string=} by the name on "Resolved by" (default: this person) @returns {boolean} whether anything changed
 */
export function setNoteResolved(noteId, resolved, by) {
	const note = get(annotations).find((a) => a.id === noteId);
	if (!note || !!note.resolved === !!resolved) return false;
	const { resolved: _old, ...rest } = note;
	setAnnotation(resolved ? { ...rest, resolved: { by: by || myAuthorName(), ts: Date.now() } } : rest);
	return true;
}

/** 37 R16: take a reply back (a tombstone; undo restores it) @param {string} noteId @param {string} replyId */
export function deleteReply(noteId, replyId) {
	const note = get(annotations).find((a) => a.id === noteId);
	if (!note?.replies?.some((/** @type {any} */ r) => r.id === replyId && !r.deleted)) return false;
	const now = Date.now();
	setAnnotation({ ...note, replies: note.replies.map((/** @type {any} */ r) => (r.id === replyId ? { ...r, deleted: true, at: now } : r)) });
	return true;
}

/** the replies a person sees (tombstones hidden) @param {any} note */
export function visibleReplies(note) {
	return (note?.replies ?? []).filter((/** @type {any} */ r) => !r.deleted);
}

/** Apply the full set from a peer (merge by id). A note in it that was removed here meanwhile is said to be removed to
 * the peer that still holds it. @param {any[]} list @param {any} [conn] the link it came over */
export function applyAnnotationsSnapshot(list, conn) {
	if (!Array.isArray(list)) return;
	list.forEach((annotation) => {
		// a note from before notes had a stamp is older than any change made here
		const note = annotation && typeof annotation === 'object' && !Number.isFinite(annotation.changedAt) ? { ...annotation, changedAt: 0 } : annotation;
		if (applyAnnotation({ op: 'set', annotation: note }) === false && conn?.open)
			sendToPeer(conn, { type: 'annotation', op: 'delete', annotation: { id: note.id }, at: removedNotes.get(note.id) });
	});
}

/** Full-state reply on handshake, retrying until our connection back is open @param {string} peerId */
export function sendAnnotations(peerId, attempt = 0) {
	/** @type {any} */
	const peer = get(peers);
	if (!peer) return;
	const list = get(annotations);
	if (list.length === 0) return;
	const conn = peer.connections[peerId];
	if (!conn || !conn.open) {
		retryUntilOpen(attempt, 20, 500, (n) => sendAnnotations(peerId, n));
		return;
	}
	sendToPeer(conn, { type: 'annotations', annotations: list });
}

/**
 * Start a new note on an object. Anchored at the EXACT pointed spot when a
 * world point is given (87), otherwise at the bounding-box top.
 * @param {string=} uuid - defaults to the selected object
 * @param {number[] | null=} worldPoint - raycast hit to pin at
 */
export function addAnnotation(uuid, worldPoint = null) {
	const targetUuid = uuid ?? get(selectedObject)?.uuid;
	const object = targetUuid ? objectOf(targetUuid) : null;
	if (!object) {
		showToast('Select an object to annotate');
		return;
	}
	let worldAnchor;
	if (worldPoint) {
		worldAnchor = new THREE.Vector3().fromArray(worldPoint);
	} else {
		const box = new THREE.Box3().setFromObject(object);
		worldAnchor = box.getCenter(tempVector.clone());
		worldAnchor.y = box.max.y + 0.25;
	}
	object.updateMatrixWorld(true);
	const offset = object.worldToLocal(worldAnchor.clone()).toArray();
	// H12: a SCENE-ROOT anchor (env rig, module content) is rebuilt with a fresh
	// uuid every boot — remember its fixed name so the note can re-key instead of
	// being pruned as an orphan.
	const onScene = targetUuid === SCENE_NOTE_ANCHOR; // review-mode (c): "Add note here" on empty space
	const inObjects = onScene || !!get(objectsGroup)?.getObjectByProperty('uuid', object.uuid);
	activeAnnotation.set({
		draft: normalizeAnnotation({
			id: crypto.randomUUID(),
			objectUuid: onScene ? SCENE_NOTE_ANCHOR : object.uuid,
			objectName: inObjects ? '' : object.name || '',
			offset,
			text: '',
			// H10: never the literal 'me' — the stored author must read correctly
			// for every peer and for anyone who loads the saved file
			author: myAuthorName(),
			authorKey: myAuthorKey(),
			ts: Date.now()
		})
	});
}

/**
 * Focus the camera on a pin and open its note. `mode` picks the popover face
 * (a bare `{id}` keeps meaning view, for back-compat).
 * NOTE: `flyTo` bails in VR/spectator and the popover is DOM (invisible
 * in-headset), so this degrades to a no-visible-change there.
 * @param {string} id @param {'view'|'edit'=} mode
 */
export function openAnnotation(id, mode = 'view') {
	const annotation = get(annotations).find((a) => a.id === id);
	if (!annotation) return;
	activeAnnotation.set({ id, mode });
	flyToAnnotation(id);
}

/**
 * Go to a note WITHOUT opening its card — the "double click to open" reading mode
 * (Settings ▸ Interface) and the drawer's group arrows use this, so stepping
 * through a scene full of notes is pure navigation.
 * @param {string} id
 */
export function focusAnnotation(id) {
	const annotation = get(annotations).find((a) => a.id === id);
	if (!annotation) return;
	// navigating to a different note dismisses the card that was open
	activeAnnotation.update((active) => (active?.id && active.id !== id ? null : active));
	flyToAnnotation(id);
}

/** Fly to a note's framing (or the generic approach) and honor its follow hint @param {string} id */
function flyToAnnotation(id) {
	const annotation = get(annotations).find((a) => a.id === id);
	if (!annotation) return;
	visitedNote.set(id);
	// a new note takes over the camera: never keep riding the previous one
	if (get(followingNote) && get(followingNote)?.id !== id) stopNoteFollow();
	const object = objectOf(annotation.objectUuid);
	/** @type {any} */
	const camera = get(globalCamera);
	if (object) {
		const world = object.localToWorld(new THREE.Vector3().fromArray(annotation.offset));
		if (annotation.camera) {
			// H11: the author saved a FRAMING for this note — use it verbatim
			flyTo(annotation.camera.position, annotation.camera.target);
		} else {
			// approach along the current view direction, stopping ~4m from the pin
			const direction = camera
				? camera.position.clone().sub(world).normalize()
				: new THREE.Vector3(0.5, 0.4, 0.5).normalize();
			flyTo(world.clone().add(direction.multiplyScalar(4)), world);
		}
	}
	// H11: the author asked for this note to be watched — start the LOCAL session
	// once the fly has settled, so our own tween isn't read as the handover signal
	if (annotation.follow) setTimeout(() => startNoteFollow(id), FLY_MS + 60);
}

// --- H11 follow sessions ------------------------------------------------------
// A follow session is LOCAL and per-viewer: the editor camera belongs to the
// person driving it, so nothing here replicates. It deliberately OUTLIVES the
// popover — you start it, orbit freely while it rides the object, and stop it
// from the sticky indicator toast or with Esc. Following only while a card was
// open would have meant keeping a card open to keep tracking.

/** the note whose pin the camera is riding: `{id}` | null (LOCAL) */
/** @type {import('svelte/store').Writable<any>} */
export const followingNote = writable(null);

/**
 * The last note we travelled to, opened or not (LOCAL). In double-click mode no
 * card is open to say where you are, so this is what highlights the drawer row
 * and what the ‹ › arrows step from — otherwise every press would restart at the
 * top of the group.
 * @type {import('svelte/store').Writable<string>}
 */
export const visitedNote = writable('');

const FLY_MS = 400; // objectActions.flyTo's tween length
const FOLLOW_TOAST = 'note-follow';
/** the pin position we last followed */
let followAnchor = /** @type {any} */ (null);
/**
 * The `cameraClaim` value when our session started. HANDOVER is an explicit
 * signal, not a guess: every flyTo (focus, bookmark, another note) bumps the
 * counter, so we can let go without ever mistaking a user PAN — which moves the
 * orbit target exactly like we do — for someone else taking the camera.
 */
let followClaim = 0;

/**
 * ONE Escape owner for notes, with a deliberate order: the first Esc gives the
 * CAMERA back (stops a follow session), the second closes the note card. Two
 * separate listeners would have raced — and the card's own keydown only fired
 * when focus happened to be inside it, so Esc did nothing after a marker click.
 * @param {KeyboardEvent} event
 */
function onNotesEscape(event) {
	if (event.key !== 'Escape') return;
	if (get(anyModalOpen)) return; // a modal owns Esc while it is up
	if (get(followingNote)) {
		stopNoteFollow();
		return;
	}
	if (get(activeAnnotation)) activeAnnotation.set(null);
}
if (typeof window !== 'undefined') window.addEventListener('keydown', onNotesEscape);

/** Ride this note's pin with the camera until something stops us @param {string} id */
export function startNoteFollow(id) {
	const annotation = get(annotations).find((a) => a.id === id);
	if (!annotation) return;
	// these modes own the camera themselves
	if (get(isVRMode) || get(specatorMode) || get(isLocked)) return;
	const world = annotationWorldPosition(id);
	/** @type {any} */
	const controls = get(orbitControls);
	if (!world || !controls) return;
	followAnchor = world.clone();
	followClaim = get(cameraClaim);
	followingNote.set({ id });
	showInfoToast(
		FOLLOW_TOAST,
		'Following note #' + noteNumber(id) + ': the camera rides it as it moves (Esc to stop)',
		[{ label: 'Stop following', action: () => stopNoteFollow() }],
		() => stopNoteFollow()
	);
}

export function stopNoteFollow() {
	if (!get(followingNote)) return;
	followingNote.set(null);
	followAnchor = null;
	dismissToastById(FOLLOW_TOAST);
}

/**
 * One follow step, driven per frame from the scene (AnnotationPins.svelte).
 * Translating BOTH the camera and the orbit target by the pin's delta keeps the
 * user's own orbit/zoom intact — the offset they chose is preserved, which is
 * also how a note's saved framing stays live while its object moves.
 */
export function tickNoteFollow() {
	const session = get(followingNote);
	if (!session) return;
	if (get(isVRMode) || get(specatorMode) || get(isLocked)) return stopNoteFollow();
	const world = annotationWorldPosition(session.id);
	/** @type {any} */
	const controls = get(orbitControls);
	/** @type {any} */
	const camera = get(globalCamera);
	if (!world || !controls || !camera) return stopNoteFollow();
	// HANDOVER: another camera owner announced itself (focus, bookmark, opening a
	// different note). The user's own orbit/pan/zoom never bumps this, so their
	// navigation stays free while we ride the pin.
	if (get(cameraClaim) !== followClaim) return stopNoteFollow();
	if (!followAnchor) followAnchor = world.clone();
	const delta = world.clone().sub(followAnchor);
	if (delta.lengthSq() > 0) {
		camera.position.add(delta);
		controls.target.add(delta);
		controls.update();
		followAnchor.copy(world);
	}
}

/**
 * World position of a pin right now (drives the popover's projection loop).
 * Accepts a stored note id OR a draft-shaped object (`{objectUuid, offset}`),
 * so a not-yet-saved note anchors at the clicked point too.
 * @param {string | any} idOrAnnotation
 */
export function annotationWorldPosition(idOrAnnotation) {
	const annotation =
		typeof idOrAnnotation === 'string'
			? get(annotations).find((a) => a.id === idOrAnnotation)
			: idOrAnnotation;
	if (!annotation?.objectUuid || !Array.isArray(annotation.offset)) return null;
	const object = objectOf(annotation.objectUuid);
	if (!object) return null;
	return object.localToWorld(new THREE.Vector3().fromArray(annotation.offset));
}

/**
 * H12: re-key notes whose SCENE-ROOT anchor came back with a new uuid (env rig /
 * module content is rebuilt every boot). Local heal — the corrected uuid rides
 * the next save/edit; peers heal the same way from their own scene.
 * @returns {number} how many notes were re-keyed
 */
export function healAnnotationAnchors() {
	let healed = 0;
	annotations.update((list) => {
		const next = list.map((a) => {
			if (!a.objectName || objectOf(a.objectUuid)) return a;
			const found = get(globalScene)?.getObjectByName(a.objectName);
			if (!found) return a;
			healed++;
			return { ...a, objectUuid: found.uuid };
		});
		return healed ? next : list;
	});
	return healed;
}

// Pins die with their object (deletion replicates, so every peer prunes the same)
// — but only after a GRACE window: a restore/regeneration briefly has the note
// without its object, and pruning inside that gap silently ate notes (H12).
const PRUNE_GRACE_MS = 3000;
/** @type {Map<string, number>} */
const missingSince = new Map();
let pruneTimer = /** @type {any} */ (null);

/** One heal-then-prune sweep (exported for tests; normally debounced below) */
export function sweepAnnotations() {
	if (!get(objectsGroup)) return;
	healAnnotationAnchors();
	const now = Date.now();
	annotations.update((list) => {
		const kept = list.filter((a) => {
			// objectOf also sees scene-root system objects (env rig, module content)
			if (objectOf(a.objectUuid)) {
				missingSince.delete(a.id);
				return true;
			}
			const first = missingSince.get(a.id);
			if (first === undefined) {
				missingSince.set(a.id, now);
				return true;
			}
			if (now - first < PRUNE_GRACE_MS) return true;
			missingSince.delete(a.id);
			return false;
		});
		return kept.length === list.length ? list : kept;
	});
	// notes still inside the grace window need one more look after it expires —
	// objectsGroup may never tick again after the delete that orphaned them
	if (missingSince.size) {
		clearTimeout(pruneTimer);
		pruneTimer = setTimeout(sweepAnnotations, PRUNE_GRACE_MS + 100);
	}
}

objectsGroup.subscribe(() => {
	clearTimeout(pruneTimer);
	pruneTimer = setTimeout(sweepAnnotations, 500);
});

// persist with the autosave snapshot
registerAnnotationsPersistence(
	() => get(annotations),
	(/** @type {any[]} */ list, /** @type {{merge?: boolean} | undefined} */ opts) => {
		// restored into a room that is linked: what it wrote since the draft stays
		if (opts?.merge) applyAnnotationsSnapshot(list);
		else annotations.set((Array.isArray(list) ? list : []).map(normalizeAnnotation));
		// H12: a restored scene-root anchor has a NEW uuid — re-key before the sweep
		// gets a chance to call the note an orphan
		healAnnotationAnchors();
	}
);

// H12: any annotation change schedules an autosave (notes were snapshot-only
// passengers before, so a note added after the last object change was lost)
annotations.subscribe(() => markAnnotationsDirty());
