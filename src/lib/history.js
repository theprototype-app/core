import { parseCheckedObject } from './loadGuard.js';
import { noteDeleted } from './lockDeleted';
import { writable, derived, get } from 'svelte/store';
import { objectsGroup, TControls, selectedObject, pokeScene } from '../stores/sceneStore';
import { peers, showToast, closeSelectionInspector } from '../stores/appStore';
import { notifyExternalMove, noteHandMove, parkPosesAtBase } from '$lib/flowRuntime';
import { parkEditOverlays, stripEditOverlays } from '$lib/editOverlays';
import { fitHistory, stepActor, registerPayloadBytes, forgetPayloadBytes } from '$lib/meshBudget';
import { heldPoseNodes } from './parkHooks.js'; // a leaf
import { withWireBatch } from '$lib/wireBatch';
import { registerAskWait } from './askWait.js';
import { vectorWireElement, rebuildVectorFromRecord } from '$lib/vector/vectorGate.js'; // 64-vector (a boot leaf); 108 M3: the heavy record shapes' undo
import { currentHistoryGesture } from '$lib/historyGesture';
import { objectToJSON } from './slotGroups.js'; // 105: one serializer for slot groups
import { markLatticesDirty } from './lattice/latticeMark.js'; // 111 deform
import { onPrivateLeft } from './privateHold.js'; // a leaf

// Undo/redo for local edits; remote peers' changes are not recorded, so
// histories stay per-user.
// - transform entries (default): { uuid, before: {pos,rot,scale}, after: {...} }
// - built-in kinds: 'create'/'delete' (object presence, snapshot-based) and
//   'transformSet' (batch of transforms)
// - other kinds register an applier via registerHistoryKind(kind, apply)
//   ('verts' from mesh editing, 'group'/'props' from objectActions,
//   'material' from materialsHandler)

const LIMIT = 50;
export const SNAPSHOT_LIMIT = 5_000_000; // ~5 MB of serialized object per entry (also the material type entry's copy)

/** @type {Record<string, (entry: any, state: any) => boolean>} */
const kindHandlers = {};

/** @param {string} kind @param {(entry: any, state: any) => boolean} apply */
export function registerHistoryKind(kind, apply) {
	kindHandlers[kind] = apply;
}

// --- 37 R26: one gesture = ONE undo step -------------------------------------
// An entry recorded while a gesture is current (historyGesture.js — DragRow opens one per
// scrub and per typing session) is FOLDED into the stack top when the top belongs to the
// same gesture: a kind that registers a merge makes the top span both (first before, last
// after); any other pair becomes a 'gesture' composite. The top is mutated IN PLACE so its
// identity survives (retractEntry and the 38 lock's undo counter both key on identity),
// and a fold that lands back where the gesture started (Escape after typing) leaves no step.

/** @type {WeakMap<object, object>} entry -> the gesture it was recorded in */
const gestureOf = new WeakMap();

/**
 * @typedef {{merge: (top: any, next: any) => boolean, noop?: (entry: any) => boolean}} HistoryMerge
 * `merge` mutates `top` to span both and returns true, or returns false to keep them
 * apart; `noop` says when a merged entry changes nothing.
 */
/** @type {Record<string, HistoryMerge>} */
const mergeHandlers = {};

/** @param {string} kind @param {HistoryMerge} handler */
export function registerHistoryMerge(kind, handler) {
	mergeHandlers[kind] = handler;
}

/** @param {string} key @param {any} value */
const dropStamps = (key, value) => (key === 'changedAt' ? undefined : value);
/**
 * Same content? A latest-wins document re-stamps `changedAt` on every write, so a revert
 * to the starting value still differs by its stamp — compare without them.
 * @param {any} a @param {any} b
 */
export const sameJson = (a, b) => JSON.stringify(a ?? null, dropStamps) === JSON.stringify(b ?? null, dropStamps);
/** the plain transform entry (no kind) */
const KIND_TRANSFORM = 'transform';
/** @param {any} entry */
const kindOf = (entry) => entry?.kind ?? KIND_TRANSFORM;
/** what an entry edits, so a composite folds a later edit into the right member @param {any} entry */
const targetOf = (entry) => entry?.uuid ?? entry?.key ?? null;

/** @param {any} top @param {any} next */
function mergeSame(top, next) {
	if (kindOf(top) !== kindOf(next)) return false;
	const handler = mergeHandlers[kindOf(top)];
	return !!handler && handler.merge(top, next);
}

/** @param {any} entry @returns {boolean} */
function isNoop(entry) {
	if (entry?.kind === 'gesture') return entry.entries.every(isNoop);
	return !!mergeHandlers[kindOf(entry)]?.noop?.(entry);
}

/** Fold `next` into `top` (both of one gesture). Mutates `top`. @param {any} top @param {any} next */
function foldIntoGesture(top, next) {
	if (top.kind === 'gesture') {
		// the newest member editing the same target takes it; a member in between that
		// edits the same target ends the search (folding past it would reorder the replay)
		const target = targetOf(next);
		for (let i = top.entries.length - 1; i >= 0; i--) {
			const member = top.entries[i];
			if (mergeSame(member, next)) return;
			if (target === null || targetOf(member) === target) break;
		}
		top.entries.push(next);
		return;
	}
	if (mergeSame(top, next)) return;
	const first = { ...top };
	for (const key of Object.keys(top)) delete top[key];
	Object.assign(top, { kind: 'gesture', label: 'Edit', entries: [first, next], before: 'before', after: 'after' });
}

/**
 * Record `entry` into `list` (the undo stack's array or the open batch) as part of the
 * current gesture. Returns true when it folded into the top, plus whether the top is now
 * a no-op the caller should drop.
 * @param {any[]} list @param {any} entry @param {object} gesture
 */
function foldIntoTop(list, entry, gesture) {
	const top = list[list.length - 1];
	if (!top || gestureOf.get(top) !== gesture) return null;
	// build-history-tags: a step of one call never takes another's entry in (a rollback takes back by tag)
	if ((top.call ?? null) !== (entry?.call ?? null)) return null;
	// never reach below a mesh-edit session's barrier
	if (!batch && sessionBase >= 0 && list.length <= sessionBase) return null;
	foldIntoGesture(top, entry);
	return { drop: isNoop(top), top };
}

/** @param {any} top @param {any} next */
function mergeTransform(top, next) {
	if (!top.uuid || top.uuid !== next.uuid) return false;
	top.after = next.after;
	return true;
}
registerHistoryMerge(KIND_TRANSFORM, { merge: mergeTransform, noop: (e) => sameJson(e.before, e.after) });

registerHistoryMerge('transformSet', {
	merge(top, next) {
		// per object: the first before, the latest after
		for (const item of next.items) {
			const mine = top.items.find((/** @type {any} */ i) => i.uuid === item.uuid);
			if (mine) mine.after = item.after;
			else top.items.push({ ...item });
		}
		return true;
	},
	noop: (e) => e.items.every((/** @type {any} */ i) => sameJson(i.before, i.after))
});

// a fan over a selection records one batch per change: fold them member by member
registerHistoryMerge('aibatch', {
	merge(top, next) {
		if (top.entries.length !== next.entries.length) return false;
		/** @type {[any, any][]} */
		const pairs = top.entries.map((/** @type {any} */ e, /** @type {number} */ i) => [e, next.entries[i]]);
		if (!pairs.every(([a, b]) => kindOf(a) === kindOf(b) && targetOf(a) === targetOf(b))) return false;
		// dry run on shallow copies first, so a member that refuses leaves the batch untouched
		if (!pairs.every(([a, b]) => mergeSame({ ...a }, b))) return false;
		for (const [a, b] of pairs) mergeSame(a, b);
		return true;
	},
	noop: (e) => e.entries.every(isNoop)
});

/** @type {import('svelte/store').Writable<any[]>} exported READ-ONLY (tests/debug) */
export const undoStack = writable([]);
/** @type {import('svelte/store').Writable<any[]>} */
export const redoStack = writable([]);

export const canUndo = derived(undoStack, (stack) => stack.length > 0);
export const canRedo = derived(redoStack, (stack) => stack.length > 0);

// While replaying an entry the mutation sites fire again (appliers reuse the
// normal actions) — recordEntry ignores them so replays don't pollute history.
let applying = false;

// Batching (roadmap #10): while a batch is open, individual entries collect into
// it instead of the undo stack — one AI prompt commits as ONE undoable step. The
// batch branch returns BEFORE redoStack is cleared; redo is only cleared when the
// composite 'aibatch' entry is finally recorded (via recordEntry with batch=null).
/** @type {any[]|null} */
let batch = null;

/** Open a history batch. Any leftover batch is flushed first (defensive).
 * @returns {any[] | undefined} which batch it is, for the endHistoryBatch that must close this one and no other */
export function beginHistoryBatch() {
	// two-writers: inside a writer's lane the lane is the batch (one step per prompt): nothing is flushed, nothing opens
	if (laneIn) return;
	if (batch && batch.length) endHistoryBatch('Batch');
	return (batch = []);
}

/** Commit the open batch as one 'aibatch' entry (no-op if empty).
 * mesh-undo-agents: `actor` = whose step it is in the shared budget (an agent call's own owner; two connections of one
 * app are two actors). The answer is set only when THIS commit pushed steps of the same actor off the stack: how many
 * went and how many of its steps are left, so an agent's tool answer can say so.
 * `opened` = what beginHistoryBatch gave: only that batch is closed, never one that another call opened since.
 * @param {string} [label] @param {string} [actor] @param {any[] | void} [opened] @returns {{left: number, dropped: number} | undefined} */
export function endHistoryBatch(label = 'AI edit', actor, opened) {
	if (opened) unaside(opened);
	if (opened && opened !== batch) return undefined;
	if (laneIn) return undefined; // two-writers: only closeHistoryLane commits a lane
	const entries = batch;
	batch = null;
	if (!entries || !entries.length) return undefined;
	const entry = { kind: 'aibatch', label, entries, before: 'before', after: 'after', ...(actor ? { actor } : {}) };
	lastDropped = [];
	recordEntry(entry);
	const who = stepActor(entry);
	const dropped = lastDropped.filter((e) => stepActor(e) === who).length;
	lastDropped = [];
	return dropped ? { left: get(undoStack).filter((e) => stepActor(e) === who).length, dropped } : undefined;
}
/** the steps the newest record pushed off the stack @type {any[]} */
let lastDropped = [];

/** mesh-undo-agents: told about every step the limits push off the undo stack (whoever still holds the entry, e.g. the
 * agent log's line -> steps map, must let go of it, or the budget frees nothing) @type {Set<(dropped: any[]) => void>} */
const dropListeners = new Set();
/** @param {(dropped: any[]) => void} fn @returns {() => void} */
export function onHistoryDrop(fn) {
	dropListeners.add(fn);
	return () => dropListeners.delete(fn);
}

/** 37 R25: is a batch collecting entries right now (a caller that wants its own ONE entry
 * must not open a second batch inside somebody else's — beginHistoryBatch flushes) */
/** 105-slots LINK: is an undo / redo replaying right now? (a replayed linked edit must not fan again: the batch
 * holds every holder's own entry) */
export function historyApplying() {
	return applying;
}

export function historyBatchOpen() {
	return batch !== null;
}
/** how many entries the open batch holds (-1: none is open) */
export const historyBatchSize = () => (batch && !laneIn ? batch.length : -1);
/** The person's own edits that landed in a call's still empty batch while the call waited: steps of their own, before
 * the call's, marked so the action log does not take them for the call's. The batch stays open, empty. */
export function setAsidePersonSteps() {
	if (!batch || laneIn) return;
	const theirs = batch;
	batch = null;
	for (const e of theirs) {
		if (e && typeof e === 'object') e.person = true;
		recordEntry(e);
	}
	batch = [];
}

// ---- two writers in one tab (the person's Assistant and a connected AI app at once) ----
// LANES: a writer whose step spans many tool calls (the Assistant: one prompt = one step) keeps its entries in a lane
// of its own instead of the one open batch. The lane collects only while it is ENTERED (one tool call of that writer);
// between its calls the history is as if no batch were open, so another writer's call and the person's own edit make
// their own steps and flush nothing. closeHistoryLane commits the lane as ONE step, marked `lane`.
// TURNS: one writer's tool call at a time. A call of another writer waits for the running call (not for the whole
// prompt), first come first served, at most WRITER_WAIT_MS; calls of the SAME writer go together (as before). The
// person's own edits take no turn and never wait.
/** @type {Map<string, {entries: any[], outer: any[] | null}>} */
const lanes = new Map();
/** the lane entered right now @type {string | null} */
let laneIn = null;

/** start a lane (a leftover one of the same name is committed first) @param {string} id */
export function openHistoryLane(id) {
	if (lanes.has(id)) closeHistoryLane(id, 'Batch');
	lanes.set(id, { entries: [], outer: null });
}
/** from here the lane collects what is recorded (one tool call of its writer) @param {string} id @returns {boolean} */
export function enterHistoryLane(id) {
	const lane = lanes.get(id);
	if (!lane || laneIn) return false;
	lane.outer = batch;
	batch = lane.entries;
	laneIn = id;
	return true;
}
/** @param {string} id */
export function leaveHistoryLane(id) {
	const lane = lanes.get(id);
	if (lane) unaside(lane.entries);
	if (!lane || laneIn !== id) return;
	batch = lane.outer;
	lane.outer = null;
	laneIn = null;
}
/** Commit a lane as one step (nothing when it is empty); the answer is endHistoryBatch's.
 * @param {string} id @param {string} [label] @param {string} [actor] @returns {{left: number, dropped: number} | undefined} */
export function closeHistoryLane(id, label = 'AI edit', actor) {
	const lane = lanes.get(id);
	if (!lane) return undefined;
	leaveHistoryLane(id);
	lanes.delete(id);
	if (!lane.entries.length) return undefined;
	const entry = { kind: 'aibatch', label, entries: lane.entries, before: 'before', after: 'after', lane: id, ...(actor ? { actor } : {}) };
	// onto the stack itself, whatever collects right now (another writer's open call is not this step's owner)
	const open = batch;
	const inLane = laneIn;
	batch = null;
	laneIn = null;
	try {
		lastDropped = [];
		recordEntry(entry);
		const who = stepActor(entry);
		const dropped = lastDropped.filter((e) => stepActor(e) === who).length;
		lastDropped = [];
		return dropped ? { left: get(undoStack).filter((e) => stepActor(e) === who).length, dropped } : undefined;
	} finally {
		batch = open;
		laneIn = inLane;
	}
}
// card-undo-wait: WAITS. A tool call that waits for the person's answer holds no batch and no lane meanwhile: what the
// person does while the question is open is their own step, on the stack at once and marked `person` (the action log
// never takes it for the call's). What already holds steps of the call stays: they are older than those edits, and undo
// runs newest first. An app's wait never moves the Assistant's lane, and a wait with nothing to move only marks.
/** the waits now, each with what stepped aside for it @type {Set<{entries: any[] | null}>} */
const asides = new Set();
/** the call ended while it still waited (it ran out of time): nothing opens again after it @param {any[]} entries */
function unaside(entries) {
	for (const a of asides) if (a.entries === entries) asides.delete(a);
}
registerAskWait(async (wait, owner) => {
	const entries = batch && !batch.length && (!laneIn || owner === 'self') ? batch : null;
	const lane = entries && laneIn;
	const aside = { entries };
	if (lane) leaveHistoryLane(lane);
	else if (entries) batch = null;
	asides.add(aside);
	try {
		return await wait();
	} finally {
		if (asides.has(aside)) {
			if (!batch) flushPendingSeals(); // a drag not yet sealed is the person's too
			asides.delete(aside);
			if (lane) enterHistoryLane(lane);
			else if (!batch) batch = entries;
		}
	}
});

/** is this lane open (entered or not)? @param {string} id */
export function historyLaneOpen(id) {
	return lanes.has(id);
}
/** the lanes that are open but not collecting now: their entries are in no batch and not on the stack */
const idleLanes = () => [...lanes.values()].map((l) => l.entries).filter((list) => list !== batch);

/** the person's own Assistant as a writer (its lane and its turns) */
export const ASSISTANT_WRITER = 'assistant';
/** what a waiting or refused call is told the other writer is: never an app's name or id @param {string | null} other */
export const otherWriterWords = (other) => (other === ASSISTANT_WRITER ? "the other writer (the person's Assistant)" : 'the other writer (a connected AI app)');
/** how long a call waits for another writer's running call before it is refused "busy" (ms) */
export const WRITER_WAIT_MS = 15000;
/** whose call runs now, and how many of its calls @type {{writer: string, n: number} | null} */
let turn = null;
/** @type {{writer: string, go: () => void}[]} */
const turnQueue = [];
/** @type {Set<() => void>} */
const turnListeners = new Set();
const tellTurns = () => {
	for (const fn of [...turnListeners]) {
		try {
			fn();
		} catch {
			/* a listener is presentation */
		}
	}
};
function passTurn() {
	turn = null;
	const next = turnQueue.shift();
	if (next) {
		turn = { writer: next.writer, n: 1 };
		const go = [next];
		// the calls of the same writer that queued behind it go with it
		for (let i = turnQueue.length - 1; i >= 0; i--) {
			if (turnQueue[i].writer !== next.writer) continue;
			go.push(turnQueue[i]);
			turnQueue.splice(i, 1);
			turn.n++;
		}
		for (const item of go) item.go();
	}
	tellTurns();
}
/**
 * Run `fn` as one tool call of `writer`: at once when nobody else's call runs, else after it (in arrival order).
 * A wait longer than `waitMs`: `busy(other)` is the answer and `fn` never runs, or with `force` it runs anyway
 * (a commit that must not be lost). `onWait(true | false)` brackets the wait.
 * @template T
 * @param {string} writer @param {() => T | Promise<T>} fn
 * @param {{waitMs?: number, busy?: (other: string | null) => any, force?: boolean, onWait?: (waiting: boolean) => void}} [opts]
 * @returns {Promise<T>}
 */
export async function writerTurn(writer, fn, opts = {}) {
	if (!turn) turn = { writer, n: 1 };
	else if (turn.writer === writer) turn.n++;
	else {
		const got = await new Promise((resolve) => {
			/** @type {{writer: string, go: () => void}} */
			const item = {
				writer,
				go: () => {
					clearTimeout(timer);
					resolve(true);
				}
			};
			const timer = setTimeout(() => {
				const at = turnQueue.indexOf(item);
				if (at >= 0) turnQueue.splice(at, 1);
				resolve(false);
			}, opts.waitMs ?? WRITER_WAIT_MS);
			turnQueue.push(item);
			try {
				opts.onWait?.(true);
			} catch {}
			tellTurns();
		});
		try {
			opts.onWait?.(false);
		} catch {}
		if (!got) {
			tellTurns();
			if (!opts.force) return opts.busy ? opts.busy(turn?.writer ?? null) : /** @type {any} */ (undefined);
			return await fn(); // beside the holder: it takes no turn and gives none back
		}
	}
	tellTurns();
	const mine = /** @type {{writer: string, n: number}} */ (turn);
	try {
		return await fn();
	} finally {
		if (--mine.n <= 0 && turn === mine) passTurn();
		else tellTurns();
	}
}
/** whose call runs and who waits, oldest first (writer names as given to writerTurn) */
export function writersNow() {
	return { turn: turn?.writer ?? null, waiting: turnQueue.map((q) => q.writer) };
}
/** told when a turn starts, ends or a call starts to wait @param {() => void} fn @returns {() => void} */
export function onWriterTurns(fn) {
	turnListeners.add(fn);
	return () => turnListeners.delete(fn);
}

// --- build-history-tags: every entry says which call recorded it ------------------------------------------------
// A tag is {call, actor}: `call` names ONE tool call (a build), `actor` whose call it is: the call's own owner, the
// word a step's actor is known by (one idea: WHO recorded this, down to the call). recordEntry stamps both on every
// entry recorded inside the tag's span, also inside an open batch, so a failed call takes back exactly its own
// entries (rollbackTagged) wherever they ended up: its own batch, another call's batch, the stack. The span is
// SYNCHRONOUS (withHistoryTag): the person's own edit and another call's entries, recorded while this call waits,
// run outside it and are never this call's. Code that records after an await keeps its caller's tag by hand
// (keepHistoryTag, taken before the first await).
/** @typedef {{call: string, actor?: string}} HistoryTag */
/** @type {HistoryTag | null} */
let tag = null;
let callSeq = 0;
/** a tag for one call @param {string} [actor] the call's own owner @returns {HistoryTag} */
export function newHistoryTag(actor) {
	return { call: 'c' + ++callSeq, ...(actor ? { actor: String(actor) } : {}) };
}
/** run `fn` with every entry it records (synchronously) tagged `t`; null = untagged
 * @template T @param {HistoryTag | null} t @param {() => T} fn @returns {T} */
export function withHistoryTag(t, fn) {
	const outer = tag;
	tag = t;
	try {
		return fn();
	} finally {
		tag = outer;
	}
}
/** the tag of the span this is called in, to run a later part (after an await) under: `const keep = keepHistoryTag()`
 * first, `keep(() => ...)` after the await @returns {<T>(fn: () => T) => T} */
export function keepHistoryTag() {
	const t = tag;
	return (fn) => withHistoryTag(t, fn);
}
/** is this a step that only holds others (a batch, a gesture)? its members are looked at one by one @param {any} e */
const holdsEntries = (e) => !e?.call && Array.isArray(e?.entries);
/** every entry `call` recorded that the history still holds (the stack, the batches on it, the open batch), oldest
 * first @param {string} call @returns {any[]} */
function taggedEntries(call) {
	/** @type {any[]} */
	const out = [];
	/** @param {any[]} list */
	const walk = (list) => {
		for (const e of list) {
			if (e?.call === call) out.push(e);
			else if (holdsEntries(e)) walk(e.entries);
		}
	};
	walk(get(undoStack));
	for (const list of idleLanes()) walk(list);
	if (batch) walk(batch);
	return out;
}
/** how many entries `call` has recorded so far: the mark `rollbackTagged` keeps up to @param {string} call */
export function taggedCount(call) {
	return taggedEntries(call).length;
}
/** take `gone` out of a list and out of the batches in it; a batch left empty goes too @param {any[]} list @param {Set<any>} gone @returns {boolean} changed */
function pruneEntries(list, gone) {
	let changed = false;
	for (let i = list.length - 1; i >= 0; i--) {
		const e = list[i];
		if (gone.has(e)) {
			list.splice(i, 1);
			changed = true;
		} else if (holdsEntries(e) && pruneEntries(e.entries, gone)) {
			changed = true;
			forgetPayloadBytes(e); // its payload changed in place: counted again
			if (!e.entries.length) list.splice(i, 1);
		}
	}
	return changed;
}
/**
 * Take back the entries `call` recorded, newest first, through the same replicated appliers an undo uses, and drop
 * them (no redo: they never happened). Chosen by TAG, not by position: an entry anyone else recorded meanwhile (the
 * person's own edit, another call) stays where it is and is not replayed. `keep` = leave the call's first `keep`
 * entries (a mark from taggedCount: one failed item of a build). False when an applier refused.
 * @param {string} call @param {number} [keep]
 */
export function rollbackTagged(call, keep = 0) {
	const mine = taggedEntries(call).slice(keep);
	if (!keep) {
		// a step of the call the person already undid must not come back with a redo
		const redo = [...get(redoStack)];
		const all = /** @type {any[]} */ ([]);
		/** @param {any[]} list */
		const find = (list) => list.forEach((e) => (e?.call === call ? all.push(e) : holdsEntries(e) && find(e.entries)));
		find(redo);
		if (all.length && pruneEntries(redo, new Set(all))) redoStack.set(redo);
	}
	if (!mine.length) return true;
	const gone = new Set(mine);
	if (batch) pruneEntries(batch, gone);
	for (const list of idleLanes()) pruneEntries(list, gone);
	const stack = get(undoStack);
	const next = [...stack];
	if (pruneEntries(next, gone)) {
		// an open session's barrier is an index: steps taken from under it move it down with them
		if (sessionBase >= 0) sessionBase -= stack.slice(0, sessionBase).filter((e) => !next.includes(e)).length;
		undoStack.set(next);
	}
	applying = true;
	try {
		let ok = true;
		withWireBatch(() => {
			for (const entry of mine.reverse()) if (applyState(entry, entry.before) === false) ok = false;
		});
		return ok;
	} finally {
		applying = false;
	}
}

/** 107: where the history stands now, for `rollbackTo` (a multi-step call that fails part-way) */
export function historyMark() {
	const stack = get(undoStack);
	return { batch, at: batch ? batch.length : -1, top: stack[stack.length - 1] ?? null, size: stack.length };
}

/**
 * 107: take back every entry recorded since `mark`, newest first, through the same replicated appliers an undo
 * uses, and drop them (no redo: they never happened). False when the history moved under the mark (another batch
 * opened, the stack was trimmed): the caller then keeps what ran and says so.
 * @param {ReturnType<typeof historyMark>} mark
 */
export function rollbackTo(mark) {
	/** @type {any[]} */
	let entries;
	if (mark.batch) {
		if (batch !== mark.batch || batch.length < mark.at) return false;
		entries = batch.splice(mark.at);
	} else {
		if (batch) return false;
		const stack = get(undoStack);
		const at = mark.top ? stack.indexOf(mark.top) + 1 : 0;
		if ((mark.top && at === 0) || (!mark.top && mark.size > 0)) return false;
		entries = stack.slice(at);
		undoStack.set(stack.slice(0, at));
	}
	applying = true;
	try {
		let ok = true;
		withWireBatch(() => {
			for (const entry of [...entries].reverse()) if (applyState(entry, entry.before) === false) ok = false;
		});
		return ok;
	} finally {
		applying = false;
	}
}

/**
 * Q10: the words a step (or a member of a composite step) was refused with, e.g. "Undo skipped: someone else
 * changed this mesh after your step". Undefined when nothing in it was refused.
 * @param {any} step @returns {string | undefined}
 */
export function refusalOf(step) {
	return step?.refused ?? step?.entries?.map(refusalOf).find(Boolean);
}

/**
 * 37 R25: undo ONE specific entry — the Undo button on a toast, which names the action it
 * offered rather than "whatever is on top now". On top of the stack it is an ordinary undo
 * (it moves to redo, so Ctrl+Y does the action again). Deeper down (something was done
 * since) it is applied out of order and dropped — no redo, because its place in the redo
 * order would be a lie. False when the entry is gone (already undone, or evicted).
 * @param {any} entry
 */
export function undoEntry(entry) {
	const stack = get(undoStack);
	const at = stack.indexOf(entry);
	if (at < 0) return false;
	if (at === stack.length - 1) {
		undo();
		// went = it is on the redo stack now (Q10: a step refused with words leaves both stacks and did NOT go)
		return get(redoStack).includes(entry);
	}
	undoStack.update((list) => list.filter((e) => e !== entry));
	applying = true;
	try {
		return applyState(entry, entry.before);
	} finally {
		applying = false;
	}
}

// --- 107b H1: every step says what, when and who ---------------------------------------------------
// A top-level step gets `id` (h<n>, for "undo back to here"), `at` (ms) and `by`: 'you' (the person at this
// tab) or the app an agent's batch names ("Claude (connector): create_objects" -> "Claude (connector)";
// the in-app assistant's "AI: …" -> "the assistant"). LOCAL: undo stays per tab, nothing new is sent.
let stepSeq = 0;
/** who a batch label says made it @param {any} label @returns {string} */
export function authorOfLabel(label) {
	const text = typeof label === 'string' ? label : '';
	if (/^AI(:|\s|$)/.test(text)) return 'the assistant';
	const m = /^(.{1,60}?):\s/.exec(text);
	if (!m || m[1] === 'Agent') return m ? 'an agent' : 'you';
	return m[1];
}
/** @param {any} entry */
function stampStep(entry) {
	if (!entry || typeof entry !== 'object') return;
	if (!entry.id) entry.id = 'h' + ++stepSeq;
	if (!entry.at) entry.at = Date.now();
	if (!entry.by) entry.by = entry.kind === 'aibatch' ? authorOfLabel(entry.label) : 'you';
}

/** 107b H1: told about every step that lands on the stack (the hand-edit recorders cancel their own seal) @type {Set<(entry: any) => void>} */
const recordListeners = new Set();
/** @param {(entry: any) => void} fn @returns {() => void} */
export function onHistoryRecord(fn) {
	recordListeners.add(fn);
	return () => recordListeners.delete(fn);
}
/** @param {any} entry */
function tellRecorded(entry) {
	for (const fn of [...recordListeners]) {
		try {
			fn(entry);
		} catch (error) {
			console.log('history listener failed', error);
		}
	}
}

/** 107b H1: the redo stack, read-only (the list in words) */
export function redoSteps() {
	return get(redoStack);
}

/** @param {any} entry */
export function recordEntry(entry) {
	if (applying) return;
	// build-history-tags: the entry is the open call's (its tag), and a listener's own record is not (a hand edit's seal)
	if (tag && entry && typeof entry === 'object' && !entry.call) {
		entry.call = tag.call;
		if (tag.actor && !entry.actor) entry.actor = tag.actor;
	}
	if (tag) withHistoryTag(null, () => tellRecorded(entry));
	else tellRecorded(entry);
	const gesture = currentHistoryGesture();
	if (gesture) {
		const folded = foldIntoTop(batch ?? get(undoStack), entry, gesture);
		if (folded) {
			forgetPayloadBytes(folded.top); // its payload changed in place: counted again
			if (batch) {
				if (folded.drop) batch.pop();
				return;
			}
			// same identity on top, so notify by hand (or drop a step that changes nothing)
			undoStack.update((stack) => (folded.drop ? stack.slice(0, -1) : [...stack]));
			redoStack.set([]);
			return;
		}
		gestureOf.set(entry, gesture);
	}
	if (batch) {
		batch.push(entry);
		return; // deferred — redoStack stays until the batch commits
	}
	// a step made while a call waits for its answer, that no call made (an agent's step names its actor)
	if (asides.size && entry && !entry.actor && !entry.call && !entry.lane) entry.person = true;
	stampStep(entry);
	// A COUNT is not a budget once a single entry can be megabytes (a meshgeo entry holds a before AND an after, up
	// to 500k vertices each), so the stack has two limits: LIMIT steps and HISTORY_BYTES (99 K3: a typed array steps
	// share by reference is counted once). The NEWEST entry is never dropped, however big it is.
	// mesh-undo-agents: both limits are shared fairly between the person and each connected AI app (fitHistory):
	// a flood pushes out the flooder's own old steps, never someone else's.
	const fit = fitHistory([...get(undoStack), entry], LIMIT);
	if (fit.dropped.length && sessionBase >= 0) {
		// the open session's barrier is an index: steps dropped from under it move it down with them
		const before = get(undoStack);
		const base = sessionBase;
		sessionBase -= fit.dropped.filter((e) => before.indexOf(e) >= 0 && before.indexOf(e) < base).length;
	}
	undoStack.set(fit.next);
	if (fit.dropped.length) {
		lastDropped = fit.dropped;
		for (const fn of [...dropListeners]) {
			try {
				fn(fit.dropped);
			} catch (error) {
				console.log('history drop listener failed', error);
			}
		}
	}
	redoStack.set([]);
	// 15-F: the pre-session redo entries this barrier protected are gone now
	if (sessionBase >= 0) sessionRedoBase = 0;
}

/** Remove a specific entry from the undo stack by IDENTITY (19-A: the adjust
 * engine's revert — the op's own geometry restore already replicated, so this
 * touches no wire and leaves the redo stack alone). No-op when the entry was
 * already undone or evicted by the LIMIT trim. @param {any} entry */
export function retractEntry(entry) {
	undoStack.update((stack) => stack.filter((e) => e !== entry));
}

// --- 15-F: session-scoped undo (mesh-edit sessions) -------------------------
// While an Edit Mesh session is active, a live BARRIER keeps undo/redo inside
// the session's own steps: entries keep landing on undoStack normally (NOT the
// batch API — beginHistoryBatch diverts entries away, so a mid-session Ctrl+Z
// would pop PRE-session entries, strictly worse), and sealing on Done collapses
// everything above the barrier into ONE entry. Driven by editSession.js.

let sessionBase = -1; // undoStack length at session start; -1 = no session
let sessionRedoBase = 0; // redoStack length at session start (protected below)

/** Forget every step: the scene they belong to is not on screen any more (another one was loaded, a private one was
 * left), so an undo would put its objects and documents into this one. Steps of a call that is still running go too. */
export function forgetHistory() {
	for (const list of idleLanes()) list.length = 0;
	for (const lane of lanes.values()) if (lane.outer) lane.outer.length = 0;
	if (batch) batch.length = 0;
	if (sessionBase >= 0) sessionBase = 0;
	sessionRedoBase = 0;
	undoStack.set([]);
	redoStack.set([]);
}
onPrivateLeft(forgetHistory);

/** The steps as they are now, for an Undo that puts a whole scene back (Clear scene): the returned function brings them
 * back with it. @returns {() => void} */
export function holdHistory() {
	const steps = get(undoStack);
	const undone = get(redoStack);
	return () => {
		forgetHistory();
		undoStack.set(steps);
		redoStack.set(undone);
	};
}

/** Open the barrier: undo/redo stop at the CURRENT stack tops. */
export function beginHistorySession() {
	sessionBase = get(undoStack).length;
	sessionRedoBase = get(redoStack).length;
}


/**
 * Deep value equality of two history states (99 K2: a meshgeo side holds typed arrays now, and
 * JSON.stringify writes a Float32Array as an object of index keys — slow, and never equal to the
 * plain array an older producer stored). Arrays and typed arrays compare by element.
 * @param {any} a @param {any} b @returns {boolean}
 */
function sameState(a, b) {
	if (a === b) return true;
	if (a == null || b == null || typeof a !== 'object' || typeof b !== 'object') return a === b;
	const listA = Array.isArray(a) || ArrayBuffer.isView(a);
	const listB = Array.isArray(b) || ArrayBuffer.isView(b);
	if (listA || listB) {
		/** @type {any} */ const x = a;
		/** @type {any} */ const y = b;
		if (!listA || !listB || x.length !== y.length) return false;
		for (let i = 0; i < x.length; i++) if (!sameState(x[i], y[i])) return false;
		return true;
	}
	const keysA = Object.keys(a).filter((k) => a[k] !== undefined);
	const keysB = Object.keys(b).filter((k) => b[k] !== undefined);
	if (keysA.length !== keysB.length) return false;
	for (const k of keysA) if (!sameState(a[k], b[k])) return false;
	return true;
}

/**
 * Seal the session.
 * - 'collapse' (default): pop the session's entries; all-meshgeo/verts on ONE
 *   uuid with meshgeo at both ends compacts to a single synthetic meshgeo
 *   (2 position arrays, each already ≤ the per-commit cap — replays and
 *   replicates through the registered kind, no new wire messages); anything
 *   else becomes a composite 'session' entry (the aibatch replayer).
 * - 'keep': just lift the barrier (per-op entries remain).
 * - 'discard': drop the session's entries (collider PROXY sessions — their
 *   meshgeo targets a disposed proxy and can never replay).
 * @param {'collapse'|'keep'|'discard'} [mode] @param {string} [label]
 */
export function endHistorySession(mode = 'collapse', label = 'Mesh edit') {
	if (sessionBase < 0) return;
	const base = sessionBase;
	const redoBase = sessionRedoBase;
	sessionBase = -1;
	sessionRedoBase = 0;
	if (mode === 'keep') return;
	// drop IN-SESSION redo remnants (ops undone just before Done are sealed
	// away); pre-session redos survive if no in-session entry cleared them
	redoStack.update((s) => s.slice(0, redoBase));
	const stack = get(undoStack);
	if (stack.length <= base) return; // nothing landed above the barrier
	// SELECTION entries are session-local by design: they let Ctrl+Z walk back
	// picks WHILE editing, and evaporate on Done — the sealed entry describes
	// the geometry change, not which faces happened to be lit. Dropping them
	// here also keeps the all-meshgeo/verts compaction test below reachable.
	const entries = stack.slice(base).filter((e) => e.kind !== 'selection');
	undoStack.update((s) => s.slice(0, base));
	if (mode === 'discard' || !entries.length) return;
	const first = entries[0];
	const last = entries[entries.length - 1];
	if (
		new Set(entries.map((e) => e.uuid)).size === 1 &&
		entries.every((e) => e.kind === 'meshgeo' || e.kind === 'verts') &&
		first.kind === 'meshgeo' &&
		last.kind === 'meshgeo'
	) {
		// compact — NOTE the both-ends-meshgeo guard (a refinement over the plan):
		// a 'verts' entry carries ONE vertex position, not a full snapshot, so it
		// cannot bracket the compacted before/after; verts-only or verts-bracketed
		// sessions take the composite path below, which replays each sub-entry
		// through its own kind
		if (!sameState(first.before, last.after))
			recordSealed({ kind: 'meshgeo', uuid: first.uuid, before: first.before, after: last.after, ...(first.peerRev !== undefined ? { peerRev: first.peerRev } : {}) }); // Q10: the session's FIRST count, so a peer edit inside it refuses the sealed step
		return;
	}
	recordSealed({ kind: 'session', label, entries, before: 'before', after: 'after' });
}

/**
 * mesh-tools-tail: the sealed session's entry. Inside an open batch (an agent call that runs its ops in the person's
 * Edit Mesh and then presses Done) it goes FIRST: the session's steps were on the stack before the batch opened, so
 * they are older than everything the batch holds. Pushed last, undo unwound the session before the call's own ops and
 * redo replayed the ops before the session: both left the mesh as it was before the call's ops, not before / after
 * the step.
 * @param {any} entry
 */
function recordSealed(entry) {
	if (!batch || !batch.length || applying) return recordEntry(entry);
	tellRecorded(entry);
	batch.unshift(entry);
}

/** @param {any} entry */
export function recordTransform(entry) {
	noteHandMove(entry.uuid);
	recordEntry(entry);
}

/** Batch transform entry, applied item-by-item @param {{uuid: string, before: any, after: any}[]} items */
export function recordTransformSet(items) {
	if (items.length === 0) return;
	for (const item of items) noteHandMove(item.uuid);
	recordEntry({ kind: 'transformSet', items, before: 'before', after: 'after' });
}

// --- create/delete: object presence, restored from a serialized snapshot ---

/** @type {((object: any) => any) | null} */
let referenceSnapshot = null;

/**
 * 30b integrate: content that can be REBUILT from where it came from is kept in history as
 * that reference, not as its serialized bytes. A kit piece placed from a pack is ~0.8 MB of
 * GLB and ~7.9 MB as toJSON (its textures come back as PNG data URLs), so every placement
 * toasted "too large for undo history" and level building with the kits had no undo. The
 * provider returns a toJSON element (packRefs' stub) or null for "not a reference"; the
 * restore needs nothing new, because a stub added back to the scene is refilled by the
 * same scan that refills a loaded file's or a peer's. Registered, never imported: packRefs
 * reaches the Explorer, and nothing in history's import subtree may grow that edge.
 * @param {((object: any) => any) | null} fn
 */
export function registerReferenceSnapshot(fn) {
	referenceSnapshot = fn;
}

/** heldModels.js (the editor's; a player's page keeps the plain limit): what an object would cost held as itself, and
 * how it reaches the peers again. Registered, never imported: this module is in the play page's first load.
 * @typedef {{cost: (root: any) => {bytes: number, heavy: boolean} | null, limit: number, back?: (object: any) => void, send: (object: any, parentUuid: string | null) => void}} HeldModels */
/** @type {HeldModels | null} */
let heldModels = null;
/** @param {HeldModels} fns */
export function registerHeldModels(fns) {
	heldModels = fns;
}

/**
 * Serialize an object (ObjectLoader JSON round-trip, same format the
 * `object` peer message uses for lights/parents) for create/delete entries.
 * Returns null when the object is too heavy to keep in history.
 * @param {any} object @param {boolean} [quiet] skip the too-large toast (the
 * removal-time refresh keeps the existing snapshot instead of warning twice)
 */
export function captureObjectSnapshot(object, quiet = false) {
	// a snapshot is a serialize like any other: an object deleted (or duplicated)
	// while its mesh-edit session is open must not carry the edit WIREFRAME into
	// the entry, or undo brings back a permanently wireframed object and the
	// re-broadcast hands one to every peer (editOverlays.js)
	const unpark = parkEditOverlays(object);
	// and never the frame a playing clip or motion happens to show: undo would bring the object back there for good
	const unpose = parkPosesAtBase();
	object.updateWorldMatrix?.(true, true); // the serializer reads the composed matrices
	try {
		const reference = referenceSnapshot ? referenceSnapshot(object) : null;
		// 108 M3: a HEAVY vector shape or loft is kept as its record (no triangles; undo rebuilds them, as a peer
		// does), so a loft past the snapshot limit as a mesh still gets its create / delete step
		const wire = reference ? null : vectorWireElement(object);
		const cost = reference || wire ? null : heldModels?.cost(object);
		// past the limit as JSON: the object itself is kept while it is not too big for that either
		const held = () => {
			if (cost && heldModels && cost.bytes <= heldModels.limit) return { live: object, rest: restOf(object), parentUuid: parentUuidOf(object), chars: cost.bytes };
			if (!quiet) showToast('Object is too large for undo history. This step will not be undoable');
			return null;
		};
		if (cost?.heavy) return held();
		const element = reference ?? (wire && !wire.geometries?.[0]?.data?.attributes?.position ? wire : objectToJSON(object)); // 105: slot groups survive undo
		const chars = JSON.stringify(element).length;
		if (chars > SNAPSHOT_LIMIT) return held();
		// chars: what HISTORY_BYTES counts for the entry (the measure the cap already took; never sent)
		return { element, parentUuid: parentUuidOf(object), chars };
	} catch (error) {
		console.log('captureObjectSnapshot failed', error);
		return null;
	} finally {
		unpose();
		object.updateWorldMatrix?.(true, true);
		unpark();
	}
}

/** The authored pose of an object kept as it is (called while the poses are parked): it goes on showing a motion after
 * this, so undo has to set it. @param {any} object @returns {[any, any, any, any][]} */
function restOf(object) {
	const inside = heldPoseNodes().filter((node) => {
		for (let n = node?.parent; n; n = n.parent) if (n === object) return true;
		return false;
	});
	return [object, ...inside].map((node) => [node, node.position?.clone(), node.quaternion?.clone(), node.scale?.clone()]);
}

/** @param {any} object */
const parentUuidOf = (object) => (object.parent && object.parent !== get(objectsGroup) ? object.parent.uuid : null);

/** @type {((uuid: string, on: boolean, held?: boolean) => 'held' | 'selected' | boolean | void) | null} */
let presenceSelection = null;

/**
 * 141.18: the selection half of a presence restore. A delete deselects first (the snapshot must not carry the outline
 * layer), so an object deleted while SELECTED came back unselected and the picture moved (~9-10 %, its outline).
 * objectActions registers how to put a uuid into the selection (`on`) or take it out; registered, never imported
 * (objectActions imports this module).
 * objectActions answers, for `on` false, whether the uuid WAS in the selection ('held' = with its lock); for `on` true,
 * `held` says whether to take the lock again.
 * @param {((uuid: string, on: boolean, held?: boolean) => 'held' | 'selected' | boolean | void) | null} fn
 */
export function registerPresenceSelection(fn) {
	presenceSelection = fn;
}

/**
 * Record a creation or deletion. Call with the object still in the scene
 * (deletions capture the snapshot before removal).
 * @param {'create' | 'delete'} kind @param {any} object
 * @param {{selected?: boolean, held?: boolean}} [options] 141.18: the object was selected when it went (undo selects it
 *   again), and whether we held its lock
 */
export function recordObjectPresence(kind, object, options = {}) {
	if (applying || !object) return;
	const snapshot = captureObjectSnapshot(object);
	if (!snapshot) return;
	recordEntry({
		kind,
		uuid: object.uuid,
		snapshot,
		...(options.selected ? { selected: true, ...(options.held ? { held: true } : {}) } : {}),
		before: { present: kind === 'delete' },
		after: { present: kind === 'create' }
	});
}


/** @param {any} entry @param {any} state */
function applyPresence(entry, state) {
	const group = get(objectsGroup);
	if (!group) return false;
	/** @type {any} */
	const peer = get(peers);
	const existing = group.getObjectByProperty('uuid', entry.uuid);

	if (state.present) {
		if (existing) return true; // a peer already restored it
		let object;
		try {
			object = entry.snapshot.live ?? parseCheckedObject(entry.snapshot.element, 'device', 'history');
			for (const [node, pos, quat, scale] of entry.snapshot.rest ?? []) {
				if (!pos) continue;
				node.position.copy(pos);
				node.quaternion.copy(quat);
				node.scale.copy(scale);
				node.updateMatrix();
			}
			stripEditOverlays(object); // an entry an older build recorded mid-session
			rebuildVectorFromRecord(object); // 108 M3: a heavy record shape was kept without its triangles
		} catch (error) {
			console.log('history restore failed', error);
			showToast('Cannot restore the object from history');
			return false;
		}
		const parent = entry.snapshot.parentUuid
			? group.getObjectByProperty('uuid', entry.snapshot.parentUuid)
			: null;
		(parent ?? group).add(object);
		if (entry.snapshot.live) heldModels?.back?.(object);
		markLatticesDirty(); // 111 deform: a restored object is bent on the first frame it is drawn
		pokeScene();
		// receivers take the same ObjectLoader path as light/parent sync
		// (64-vector: a heavy vector shape re-sends its record without the triangles — vectorGate.js)
		const record = peer && !entry.snapshot.live ? vectorWireElement(object) : null;
		if (peer && entry.snapshot.live) heldModels?.send(object, parent ? parent.uuid : null);
		else if (peer) peer.send({ type: 'object', element: record ?? entry.snapshot.element, groupuuid: entry.snapshot.parentUuid ?? undefined });
		if (entry.selected) presenceSelection?.(entry.uuid, true, entry.held === true); // 141.18: back as it went, selected
		return true;
	}

	if (!existing) {
		showToast('Cannot undo/redo: the object no longer exists');
		return false;
	}
	// Refresh the snapshot from the LIVE object on its way out, so redo restores
	// it exactly as it left the scene. A 'create' entry is recorded the instant
	// the object exists, but several spawn paths position it AFTERWARDS (the Add
	// menu lands it at the clicked point, the VR sleeve at the release pose) —
	// the stored snapshot held the default origin pose, so undo+redo teleported
	// the object to the world centre, on peers too (they replay this element).
	const fresh = captureObjectSnapshot(existing, true);
	if (fresh) {
		entry.snapshot = fresh;
		forgetPayloadBytes(entry); // counted again at its new size
	}
	if (get(selectedObject)?.uuid === entry.uuid) {
		// selectedObject keeps its last value on purpose (the inspector binds to
		// it) — just detach the gizmo and close it, like deselectObject does
		get(TControls)?.detach();
		closeSelectionInspector();
	}
	noteDeleted(existing);
	existing.parent?.remove(existing);
	// 141.18: a removed object leaves the selection set too. 191-int: and the entry notes whether it was IN it, so the
	// step back (redo of a create, undo of a redone delete) restores it as it went, selected or not
	const was = presenceSelection?.(entry.uuid, false);
	if (was) entry.selected = true;
	else delete entry.selected;
	if (was === 'held') entry.held = true;
	else delete entry.held;
	pokeScene();
	if (peer) peer.send({ type: 'delete', uuid: entry.uuid, peerId: peer.peer.id });
	return true;
}

registerHistoryKind('create', applyPresence);
registerHistoryKind('delete', applyPresence);
// 141.17 follow-up: a presence entry holds its object serialized, up to SNAPSHOT_LIMIT: counted in HISTORY_BYTES
/** @param {any} entry */
const presenceBytes = (entry) => entry.snapshot?.chars ?? 0;
registerPayloadBytes('create', presenceBytes);
registerPayloadBytes('delete', presenceBytes);

// --- transformSet: batch of transforms (physics restore, future multi-select) ---

registerHistoryKind('transformSet', (entry, state) => {
	const group = get(objectsGroup);
	/** @type {any} */
	const peer = get(peers);
	let any = false;
	entry.items.forEach((/** @type {any} */ item) => {
		const target = item[state]; // state is 'before' | 'after'
		const object = group?.getObjectByProperty('uuid', item.uuid);
		if (!object || !target) return;
		object.position.fromArray(target.pos);
		object.rotation.set(target.rot[0], target.rot[1], target.rot[2]);
		object.scale.fromArray(target.scale);
		notifyExternalMove(item.uuid);
		if (peer)
			peer.send({ type: 'move', uuid: item.uuid, pos: target.pos, rot: target.rot, scale: target.scale });
		any = true;
	});
	if (any) pokeScene();
	else showToast('Cannot undo/redo: the objects no longer exist');
	return any;
});

/** @type {((uuid: string, write: () => void) => void) | null} */
let restMover = null;
/** how an entry marked `rest` is written: it moves the place a clip plays from (animationPreview.movingRest) @param {(uuid: string, write: () => void) => void} fn */
export function registerRestMover(fn) {
	restMover = fn;
}

/** @param {any} entry @param {any} state */
function applyState(entry, state) {
	if (entry.kind && kindHandlers[entry.kind]) return kindHandlers[entry.kind](entry, state);

	const group = get(objectsGroup);
	const object = group?.getObjectByProperty('uuid', entry.uuid);
	if (!object) {
		showToast('Cannot undo/redo: the object no longer exists');
		return false;
	}
	const write = () => {
		object.position.fromArray(state.pos);
		object.rotation.set(state.rot[0], state.rot[1], state.rot[2]);
		object.scale.fromArray(state.scale);
		notifyExternalMove(entry.uuid); // undoing an animated object rewrites its base
		pokeScene();
		/** @type {any} */
		const peer = get(peers);
		if (peer) peer.send({ type: 'move', uuid: entry.uuid, pos: state.pos, rot: state.rot, scale: state.scale });
	};
	if (entry.rest && restMover) restMover(entry.uuid, write);
	else write();
	return true;
}

// --- aibatch/session: a composite of sub-entries replayed through applyState,
// so an AI prompt or a sealed mesh-edit session is ONE undo step. Reverse
// order on undo so ops that depend on earlier ones unwind correctly.
/** @param {any} entry @param {any} state */
function applyComposite(entry, state) {
	const undoing = state === 'before';
	const list = undoing ? [...entry.entries].reverse() : entry.entries;
	let any = false;
	for (const sub of list) {
		const target = undoing ? sub.before : sub.after;
		try {
			if (applyState(sub, target)) any = true;
		} catch (error) {
			console.log('composite sub-entry failed', error);
		}
	}
	if (!any) showToast('Cannot undo/redo: those objects no longer exist');
	return any;
}
registerHistoryKind('aibatch', applyComposite);
registerHistoryKind('session', applyComposite); // 15-F mixed-kind seals
registerHistoryKind('gesture', applyComposite); // 37 R26: one gesture's mixed entries

// 37-int-127: a recorder that seals LATER than its change (the Inspector's 500 ms transform /
// light / render-order seals) registers a flush here. Undo and redo run every flush first, so
// a Ctrl+Z pressed right after a drag undoes THAT drag instead of the step before it (which
// was the 1.26 behaviour: the drag's step landed after the undo had already run).
/** @type {Set<() => void>} */
const pendingSeals = new Set();
/** @param {() => void} flush @returns {() => void} unregister */
export function registerPendingSeal(flush) {
	pendingSeals.add(flush);
	return () => pendingSeals.delete(flush);
}
function flushPendingSeals() {
	for (const flush of [...pendingSeals]) {
		try {
			flush();
		} catch (error) {
			console.log('pending history seal failed', error);
		}
	}
}

export function undo() {
	flushPendingSeals();
	const stack = get(undoStack);
	// 15-F: inside an edit session, undo stops at the session's first step
	if (sessionBase >= 0 && stack.length <= sessionBase) {
		showToast('Start of this edit session. Press Done to undo earlier steps');
		return;
	}
	if (stack.length === 0) {
		showToast('Nothing to undo');
		return;
	}
	const entry = stack[stack.length - 1];
	undoStack.update((s) => s.slice(0, -1));
	// a step that left the stack is sealed: a later edit of its gesture is a new step
	gestureOf.delete(entry);
	applying = true;
	try {
		// 37 R1: a multi-object step undoes as ONE replicated batch, the way it was made
		if (withWireBatch(() => applyState(entry, entry.before))) {
			entry.undoneAt = Date.now(); // 107b H1: a redo through an agent checks for edits since this
			redoStack.update((s) => [...s, entry]);
		}
	} finally {
		applying = false;
	}
	refreshSelection();
}

export function redo() {
	flushPendingSeals();
	const stack = get(redoStack);
	// 15-F: pre-session redo entries are protected while a session is open
	if (sessionBase >= 0 && stack.length <= sessionRedoBase) {
		showToast('That redo is outside this edit session. Press Done first');
		return;
	}
	if (stack.length === 0) {
		showToast('Nothing to redo');
		return;
	}
	const entry = stack[stack.length - 1];
	redoStack.update((s) => s.slice(0, -1));
	applying = true;
	try {
		if (withWireBatch(() => applyState(entry, entry.after))) undoStack.update((s) => [...s, entry]);
	} finally {
		applying = false;
	}
	refreshSelection();
}

/**
 * 37 R26 (Q2): the Inspector's rows read the selected object through `selectedObject`, and
 * THREE objects are not reactive — an undo rewrote the pose and the rows kept showing the
 * pre-undo number (a scrub started from it then jumped). Every kind's replay mutates in
 * place, so poke the selection after any replay rather than in each kind.
 */
function refreshSelection() {
	if (get(selectedObject)?.uuid) selectedObject.update((v) => v);
}
