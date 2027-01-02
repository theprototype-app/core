// 55 A8 — THE AGENT PAGE's half of the action log. Loaded by a dynamic import, and only when the
// page is an agent's (`&agent` / agentApi), so nothing here touches anybody else's boot.
//
// Every AI tool call on this page (tpAgent.exec, or the in-app assistant) passes through
// `executeAiTool`; its observer seam hands us the call before it runs and its result after.
// We note the undo stack's top before the call, and once the call's history has SETTLED (a
// caller may still be closing its one-undo-step batch when the call returns), every entry
// above that mark is this call's — kept by line id, so an editor's per-line Undo can come back
// here, the only page that holds them.
import { get } from 'svelte/store';
import { undoStack, undoEntry, historyBatchOpen, redo, redoSteps, refusalOf, onHistoryDrop } from './history.js';
import { setAiToolObserver } from './ai/tools.js';
import { objectsGroup } from '../stores/sceneStore';
import { peers, showToast } from '../stores/appStore';
import { entryId } from './agentLogCore.js';
import { summarizeToolCall, touchedUuids } from './agentLogSummary.js';
import { publishAgentEntry, publishAgentUndone, setAgentUndoHandler, agentLog, agentName } from './agentLog.js';
import { agentInbox } from './agent/agentInbox.js';
import { peerEditLog } from './peerFacts.js';
import { remoteSimulating } from './physics.js';
import { pickUndoLines, entryUuids, personEntriesAbove, undoConflicts, conflictWords, linesSince, CHECKPOINT_MAX } from './undoLastCore.js';
// 113-consent row 7: AgentLog reaches the plan through this (already lazy) module, so undoLastCore gets no chunk of its own
export { peerUndoPlan } from './undoLastCore.js';
import { ownerOf } from './agent/confirmCore.js';
import { meshRevHooks } from './meshGeoApply.js';

/** line id -> the history entries the call recorded @type {Map<string, any[]>} */
const historyOf = new Map();
// mesh-undo-agents: a step the history limits pushed off the stack must not live on in this map (a 100,000-triangle
// edit holds about 16 MB: with the lines keeping them, the 256 MiB budget freed nothing for an agent's steps). The
// line keeps an empty list: its Undo press still marks it, history no longer counts it.
onHistoryDrop((dropped) => {
	const gone = new Set(dropped);
	const redo = new Set(redoSteps());
	for (const [id, steps] of historyOf) if (steps.some((/** @type {any} */ s) => gone.has(s))) historyOf.set(id, steps.filter((/** @type {any} */ s) => !gone.has(s) || redo.has(s)));
});
/** mesh-undo-agents (tests): the undo steps the log's lines still hold @returns {any[]} */
export const heldSteps = () => [...new Set([...historyOf.values()].flat())];
/** line id -> whose call it was (the call's own owner, fixed when it started; local, never sent) @type {Map<string, string>} */
const lineOwner = new Map();
/** this tab's log lines that belong to `owner`'s own calls @param {string | undefined} owner */
const ownLines = (owner) => {
	const who = ownerOf(owner);
	return get(agentLog).filter((/** @type {any} */ l) => lineOwner.get(l?.id) === who);
};
/** the undo steps of `owner`'s own calls @param {string} owner */
const ownSteps = (owner) => new Set([...historyOf].filter(([id]) => lineOwner.get(id) === owner).flatMap(([, steps]) => steps));
/** mesh-tools-tail: the calls history took back that Redo can still bring back, oldest first: the line, its
 * history entries (now on history's redo stack), whose call it was and when it was undone (local, never sent)
 * @type {{line: any, steps: any[], owner: string, at: number}[]} */
const undoneCalls = [];
let seq = 0;
let started = false;
/** 86 B3's `accept`: whether a call is the recorded agent's, from the call's own owner @type {((by?: string, owner?: string) => boolean) | null} */
let acceptNow = null;
/** lines still settling (a call's line lands a beat after its result) @type {Set<Promise<void>>} */
const settling = new Set();
/** when the host's simulation was last seen running: its `move`s are nobody's edits (R6) */
let simSeenAt = 0;
/** @type {(() => void) | null} */
let simWatch = null;
/** how long after a simulation stops its restore `move`s may still land (ms) */
const SIM_SETTLE_MS = 3000;

/** @param {string} uuid */
function nameOf(uuid) {
	/** @type {any} */
	const group = get(objectsGroup);
	const obj = group?.getObjectByProperty?.('uuid', uuid);
	return obj?.name ? String(obj.name) : '';
}

/** resolve once no batch is open (bounded) @returns {Promise<void>} */
function settled() {
	return new Promise((resolve) => {
		const t0 = Date.now();
		const poll = () => {
			if (!historyBatchOpen() || Date.now() - t0 > 3000) return resolve(undefined);
			setTimeout(poll, 20);
		};
		setTimeout(poll, 0);
	});
}

/** Q10 part 2: the log line of an agent's mesh edit that a peer's edit of the same moment replaced @param {string} on the object's name @param {string} by the peer's name */
export const meshEditReplacedLine = (on, by) => 'lost its edit of the mesh' + (on ? ' of ' + on : '') + ': ' + by + ' changed it at the same moment, and that edit is kept';

/**
 * Start recording. Idempotent.
 * @param {{name?: string | ((by?: string) => string), accept?: (by?: string, owner?: string) => boolean}} [opts] 86 B3: the Claude connector records in a PERSON's tab,
 *   where the in-app assistant runs through the same `executeAiTool` — `accept` says whether a call is the
 *   connector's (others get no line), and `name` is the fixed label its lines carry ("Claude (connector)"), given the
 *   app the call acts for (`by`) and read when the call STARTS: the line is written after it settles, when another
 *   app's call may already be running
 */
export function startAgentRecorder(opts = {}) {
	if (started) return;
	started = true;
	acceptNow = opts.accept ?? null;
	simWatch = remoteSimulating.subscribe((v) => {
		if (v) simSeenAt = Infinity;
		else if (simSeenAt === Infinity) simSeenAt = Date.now() + SIM_SETTLE_MS;
	});
	setAiToolObserver((/** @type {string} */ tool, /** @type {any} */ args, /** @type {string | undefined} */ by, /** @type {string | undefined} */ owner) => {
		if (opts.accept && !opts.accept(by, owner)) return;
		// whose line it is, fixed when the call starts: history and checkpoints take back only that caller's own
		const callOwner = ownerOf(owner);
		const label = typeof opts.name === 'function' ? opts.name(by) : opts.name;
		const before = new Set(get(undoStack));
		/** @param {any} result */
		const write = async (result) => {
			const text = summarizeToolCall(tool, args, result, nameOf);
			if (!text) return;
			await settled();
			// two-writers: the Assistant's prompt may commit its lane while this call's line settles: never this line's step
			const mine = get(undoStack).filter((e) => !before.has(e) && !e?.lane && !e?.person); // nor what the person did while it ran
			/** @type {any} */
			const p = get(peers);
			const me = String(p?.peer?.id || 'me').toLowerCase();
			const id = entryId(me, ++seq);
			if (mine.length) historyOf.set(id, mine);
			lineOwner.set(id, callOwner);
			publishAgentEntry({
				id,
				peer: me,
				name: label ?? agentName(me), // 89: per app, the app of THIS call
				tool,
				text,
				uuids: touchedUuids(tool, args, result),
				at: Date.now(),
				ok: !result?.error,
				undoable: mine.length > 0,
				// 56 C11: which chat this call belongs to, so two chats never mix in the window
				chatId: agentInbox().state().chatId ?? undefined
			});
		};
		return (/** @type {any} */ result) => {
			const job = write(result).finally(() => settling.delete(job));
			settling.add(job);
			return job;
		};
	});
	// Q10 part 2: a commit of this mesh made HERE was replaced by a peer's of the same moment. It was the agent's when
	// the newest history step belongs to one of its edit_mesh lines: then the log says so, once (the person gets the toast)
	meshRevHooks.replaced = (uuid, _words, by) => {
		const top = get(undoStack).at(-1);
		/** @type {any} */
		const p = get(peers);
		const me = String(p?.peer?.id || 'me').toLowerCase();
		if (!top) return;
		// the line of a call is written just after its answer: look again for a moment (the crossing may beat it)
		let tries = 0;
		const look = () => {
			const line = [...get(agentLog)].reverse().find((e) => e.peer === me && e.tool === 'edit_mesh' && !e.undone && historyOf.get(e.id)?.includes(top));
			if (line) return say(line);
			if (started && ++tries < 30) setTimeout(look, 100);
		};
		/** @param {any} line */
		const say = (line) => {
			const on = nameOf(uuid);
			publishAgentEntry({
				id: entryId(me, ++seq),
				peer: me,
				name: line.name,
				tool: 'edit_mesh',
				text: meshEditReplacedLine(on, by),
				uuids: [uuid],
				at: Date.now(),
				ok: false,
				undoable: false,
				chatId: line.chatId
			});
		};
		look();
	};
	setAgentUndoHandler((id, from) => {
		const entry = get(agentLog).find((e) => e.id === id);
		const steps = historyOf.get(id);
		if (!entry || entry.undone || !steps) return;
		// out of order is allowed — a line deep in the log undoes on its own, the toast Undo's rule.
		// (Not `undoLine`: a person's press marks the line even when its steps have aged out.)
		for (const step of [...steps].reverse()) undoEntry(step);
		historyOf.delete(id);
		publishAgentUndone(entry);
		showToast((from === entry.peer ? 'You' : String(from).slice(0, 5).toUpperCase()) + ' undid "' + entry.text + '".');
	});
}

/** 86: the connector stopped recording (its tab disconnected) — the lines it already wrote stay undoable */
export function stopAgentRecorder() {
	if (!started) return;
	started = false;
	acceptNow = null;
	simWatch?.();
	simWatch = null;
	setAiToolObserver(null);
	meshRevHooks.replaced = null;
}

/** does THIS call belong to the recorded agent? (an in-app assistant beside the connector does not)
 * @param {string} [owner] the call's own owner (its tool options) */
export function recordingThisCall(owner) {
	return started && (!acceptNow || acceptNow(undefined, owner));
}

/**
 * R6 `history`: take back this agent's own last call(s). All or nothing: if a person has since edited
 * anything those calls touched, nothing is undone and the answer lists it.
 * @param {number} count
 * @returns {Promise<any>}
 */
export async function undoLastCalls(count, opts = /** @type {{preview?: boolean, owner?: string}} */ ({})) {
	const who = ownerOf(opts.owner);
	// a call's line lands just after its result: the call before this one must be in the log first
	await Promise.all([...settling]);
	/** @type {any} */
	const p = get(peers);
	const me = String(p?.peer?.id || 'me').toLowerCase();
	const stack = get(undoStack);
	const stepsOf = (/** @type {any} */ line) => historyOf.get(line.id);
	const lines = pickUndoLines(ownLines(who), me, count, stepsOf, stack);
	if (!lines.length) return { undone: [], note: 'There is nothing of yours left to undo.' };
	// only THIS caller's steps are its own: another app's steps above them are someone else's edit, like the person's
	const agentSteps = ownSteps(who);
	const rows = lines.map((line) => {
		const steps = /** @type {any[]} */ (stepsOf(line));
		return {
			line,
			uuids: steps.reduce((set, s) => entryUuids(s, set), new Set(line.uuids ?? [])),
			local: personEntriesAbove(stack, steps, (e) => agentSteps.has(e))
		};
	});
	const conflicts = undoConflicts(rows, peerEditLog(), { ignoreMovesUntil: simSeenAt, nameOf, peerName: agentName });
	// weather asks each time it is set: taking back the call that removed it is no way round that question
	const weather = conflicts.length ? '' : (await import('./historyWords.js')).weatherRefusal(lines.flatMap((l) => stepsOf(l) ?? []), 'undo', get((await import('./environment')).environment));
	// 107b H1: say what it would take back, or why the real call would refuse, and change nothing
	if (opts.preview) return previewAnswer(lines.map((l) => ({ tool: l.tool, text: l.text })), conflicts, weather);
	if (conflicts.length) return { error: conflictWords(conflicts), refused: true, conflicts, undone: [] };
	if (weather) return { error: weather, refused: true, undone: [] };
	/** @type {{tool: string, text: string}[]} */
	const undone = [];
	for (const line of lines) {
		if (!undoLine(line)) break; // a step could not replay (an open mesh session): the older ones stay
		undone.push({ tool: line.tool, text: line.text });
	}
	const stale = takeStale();
	if (!undone.length && stale) return { error: stale + '. Nothing was changed; that step is gone from the history.', stale: true };
	if (!undone.length) return { error: 'that step could not be undone right now (an Edit Mesh session is open?). Nothing was changed.' };
	return { undone, count: undone.length, ...(undone.length < count ? { note: 'Only ' + undone.length + ' of yours could be undone.' } : {}) };
}

/** the refusal's words for a preview: the real call has not been made @param {string} weather */
const weatherPreview = (weather) => weather.replace(/^not (undone|redone): that would/, 'The real call would refuse: it would').replace(' Nothing was changed.', '');

/**
 * 107b H1: a preview's answer — what a plain history would take back, or why it would refuse. Nothing changed.
 * @param {{tool: string, text: string}[]} would @param {any[]} conflicts
 * @param {string} [weather] why the real call would refuse for weather (historyWords.weatherRefusal), '' = it would not
 */
export function previewAnswer(would, conflicts, weather = '') {
	if (conflicts.length) return { preview: true, wouldRefuse: true, conflicts, note: conflictWords(conflicts) };
	if (weather) return { preview: true, wouldRefuse: true, note: weatherPreview(weather) };
	return { preview: true, wouldUndo: would, count: would.length, note: 'Nothing changed yet. Call history {action: "undo"} without preview to take ' + (would.length === 1 ? 'it' : 'these') + ' back.' };
}

/** 107b H1: an agent call's own words for each step it made (the history list says "added 3 boxes", not "ran create_objects") */
export function stepTextOf() {
	const byId = new Map(get(agentLog).map((l) => [l.id, l]));
	/** @type {Map<any, string>} */
	const texts = new Map();
	for (const [id, steps] of historyOf) {
		const text = byId.get(id)?.text;
		if (text) for (const s of steps) texts.set(s, String(text));
	}
	return (/** @type {any} */ entry) => texts.get(entry);
}

/** 107b H1: a running simulation streams moves nobody made by hand, up to this time (ms; 0 = none) */
export function movesIgnoredUntil() {
	return simSeenAt;
}

/** the conflict rows for some of this agent's lines (who changed their objects since)
 * @param {any[]} lines @param {any[]} stack @param {string} [owner] the caller: only its own steps are its own */
function conflictsOf(lines, stack, owner) {
	const agentSteps = ownSteps(ownerOf(owner));
	const rows = lines.map((line) => {
		const steps = /** @type {any[]} */ (historyOf.get(line.id));
		return {
			line,
			uuids: steps.reduce((set, s) => entryUuids(s, set), new Set(line.uuids ?? [])),
			local: personEntriesAbove(stack, steps, (e) => agentSteps.has(e))
		};
	});
	return undoConflicts(rows, peerEditLog(), { ignoreMovesUntil: simSeenAt, nameOf, peerName: agentName });
}

// ---------------------------------------------------------------- 85b R6b named checkpoints

/** owner -> (name -> when it was set, ms): each caller's own checkpoints @type {Map<string, Map<string, {at: number}>>} */
const checkpoints = new Map();
/** @param {string | undefined} owner @returns {Map<string, {at: number}>} */
function checkpointsOf(owner) {
	const key = ownerOf(owner);
	let m = checkpoints.get(key);
	if (!m) checkpoints.set(key, (m = new Map()));
	return m;
}

/** @param {string} [owner] the caller's own identity @returns {{name: string, at: number}[]} oldest first, its own only */
export function listCheckpoints(owner) {
	return [...checkpointsOf(owner)].map(([name, c]) => ({ name, at: c.at }));
}

/**
 * R6b: remember this moment by name. Re-using a name moves it here. The oldest goes past CHECKPOINT_MAX.
 * @param {string} name @param {string} [owner] the caller's own identity @returns {Promise<any>}
 */
export async function saveCheckpoint(name, owner) {
	await Promise.all([...settling]); // the previous call's line is in the log before the mark
	const mine = checkpointsOf(owner);
	mine.delete(name);
	mine.set(name, { at: Date.now() });
	while (mine.size > CHECKPOINT_MAX) mine.delete(/** @type {string} */ (mine.keys().next().value));
	return { checkpoint: name, saved: true, checkpoints: listCheckpoints(owner).map((c) => c.name) };
}

/**
 * R6b: what going back to a checkpoint would take back, checked (nothing changes here).
 * @param {string} name @param {string} [owner] the caller's own identity @returns {Promise<{lines: any[]} | {error: string, [k: string]: any}>}
 */
export async function planRestore(name, owner) {
	await Promise.all([...settling]);
	const mine = checkpointsOf(owner);
	const cp = mine.get(name);
	if (!cp) return { error: 'no checkpoint named "' + name + '"' + (mine.size ? '; there are: ' + [...mine.keys()].join(', ') : '; save one first with checkpoint') };
	/** @type {any} */
	const p = get(peers);
	const me = String(p?.peer?.id || 'me').toLowerCase();
	const stack = get(undoStack);
	const lines = linesSince(ownLines(owner), me, cp.at, (line) => historyOf.get(line.id), stack);
	if (!lines.length) return { lines: [] };
	const conflicts = conflictsOf(lines, stack, owner);
	if (conflicts.length) return { error: conflictWords(conflicts), refused: true, conflicts };
	return { lines };
}

/**
 * R6b: take back every one of this agent's calls since the checkpoint, newest first. All or nothing up front
 * (planRestore); a step that will not replay stops it there and says how far it got.
 * @param {string} name @param {string} [owner] the caller's own identity @returns {Promise<any>}
 */
export async function restoreCheckpoint(name, owner) {
	const plan = await planRestore(name, owner);
	if ('error' in plan) return { ...plan, undone: [] };
	if (!plan.lines.length) return { restored: name, undone: [], note: 'Nothing of yours changed since that checkpoint.' };
	/** @type {{tool: string, text: string}[]} */
	const undone = [];
	for (const line of plan.lines) {
		if (!undoLine(line)) break;
		undone.push({ tool: line.tool, text: line.text });
	}
	const stale = takeStale();
	if (!undone.length && stale) return { error: stale + '. Nothing was changed; that step is gone from the history.', stale: true, undone: [] };
	if (!undone.length) return { error: 'that could not be undone right now (an Edit Mesh session is open?). Nothing was changed.', undone: [] };
	return {
		restored: name,
		undone,
		count: undone.length,
		...(undone.length < plan.lines.length ? { note: 'Only ' + undone.length + ' of ' + plan.lines.length + ' calls could be undone.' } : {})
	};
}

/** Q10: the words the newest undoLine's step was refused with (someone else changed that mesh since) @type {string | undefined} */
let staleWords;
/** @returns {string | undefined} the words, once */
function takeStale() {
	const words = staleWords;
	staleWords = undefined;
	return words;
}

/** one line's steps, newest first, each through history's own per-entry undo @param {any} line @returns {boolean} any applied */
function undoLine(line) {
	const steps = historyOf.get(line.id);
	if (!steps) return false;
	let any = false;
	for (const step of [...steps].reverse()) {
		if (undoEntry(step)) any = true;
		staleWords = refusalOf(step) ?? staleWords; // Q10
	}
	if (!any) return false;
	// redo can bring it back only when every step went to history's redo stack (each was on top when undone)
	const onRedo = redoSteps();
	const owner = lineOwner.get(line.id);
	if (owner !== undefined && steps.every((s) => onRedo.includes(s))) undoneCalls.push({ line, steps, owner, at: Date.now() });
	historyOf.delete(line.id);
	lineOwner.delete(line.id);
	publishAgentUndone(line);
	return true;
}

/**
 * mesh-tools-tail `history {redo: true}`: bring back this agent's OWN last undone call(s), newest undone first.
 * Only what history's Redo would do next: the call's steps must be the top of the redo stack (any newer change at
 * this tab cleared them), and nobody else may have changed the same objects since the undo. All or nothing per call.
 * @param {number} count @returns {Promise<any>}
 */
export async function redoLastCalls(count, opts = /** @type {{preview?: boolean, owner?: string}} */ ({})) {
	const who = ownerOf(opts.owner);
	await Promise.all([...settling]);
	// steps that left the redo stack (a newer change, a scene switch) can never come back: forget them
	for (let i = undoneCalls.length - 1; i >= 0; i--) if (!undoneCalls[i].steps.every((s) => redoSteps().includes(s))) undoneCalls.splice(i, 1);
	/** @type {{tool: string, text: string}[]} */
	const redone = [];
	/** the redo stack as it would stand after the calls already taken @type {any[]} */
	let stack = [...redoSteps()];
	/** @type {typeof undoneCalls} */
	const take = [];
	for (let i = undoneCalls.length - 1; i >= 0 && take.length < count; i--) {
		const call = undoneCalls[i];
		if (call.owner !== who) break; // another caller's undone call is next in the redo order: not ours to pass
		const top = stack.slice(-call.steps.length).reverse();
		if (top.length !== call.steps.length || call.steps.some((s, k) => top[k] !== s)) break;
		stack = stack.slice(0, -call.steps.length);
		take.push(call);
	}
	if (!take.length) return { redone: [], note: 'There is nothing of yours to redo (only a call history {action: "undo"} just took back, with no change since).' };
	const conflicts = undoConflicts(
		take.map((c) => ({ line: { ...c.line, at: c.at }, uuids: c.steps.reduce((set, s) => entryUuids(s, set), new Set(c.line.uuids ?? [])), local: [] })),
		peerEditLog(),
		{ ignoreMovesUntil: simSeenAt, nameOf, peerName: agentName }
	);
	const weather = conflicts.length ? '' : (await import('./historyWords.js')).weatherRefusal(take.flatMap((c) => c.steps), 'redo', get((await import('./environment')).environment));
	if (opts.preview && weather) return { preview: true, wouldRefuse: true, note: weatherPreview(weather) };
	if (opts.preview) return conflicts.length ? { preview: true, wouldRefuse: true, conflicts, note: conflictWords(conflicts).replace(/^not undone/, 'not redone').replace('undoing', 'redoing') } : { preview: true, wouldRedo: take.map((c) => ({ tool: c.line.tool, text: c.line.text })), count: take.length };
	if (conflicts.length) return { error: conflictWords(conflicts).replace(/^not undone/, 'not redone').replace('undoing', 'redoing'), refused: true, conflicts, redone: [] };
	if (weather) return { error: weather, refused: true, redone: [] };
	/** @type {any} */
	const p = get(peers);
	const me = String(p?.peer?.id || 'me').toLowerCase();
	for (const call of take) {
		for (let k = 0; k < call.steps.length; k++) redo();
		const back = call.steps.filter((s) => get(undoStack).includes(s));
		undoneCalls.splice(undoneCalls.indexOf(call), 1);
		if (!back.length) break; // Redo was refused (an open Edit Mesh session protects it): the older ones stay
		// a NEW line, like a call of its own: the undone line stays marked, and this one can be undone again
		const id = entryId(me, ++seq);
		historyOf.set(id, back);
		lineOwner.set(id, who);
		publishAgentEntry({ ...call.line, id, text: 'redo: ' + call.line.text, at: Date.now(), undone: false, undoable: true });
		redone.push({ tool: call.line.tool, text: call.line.text });
		if (back.length < call.steps.length) break;
	}
	if (!redone.length) return { error: 'that could not be redone right now (an Edit Mesh session is open?). Nothing was changed.' };
	return { redone, count: redone.length, ...(redone.length < count ? { note: 'Only ' + redone.length + ' of yours could be redone.' } : {}) };
}

/**
 * 104 C3: the scene was replaced (the person's `scene` tool): every recorded step addresses objects that are
 * gone, so history and checkpoints end here. The lines stay in the log as a record.
 */
export function sceneSwitched() {
	undoneCalls.length = 0;
	historyOf.clear();
	lineOwner.clear();
	checkpoints.clear();
}

/** test seam: forget the recorder's state */
export function resetAgentRecorder() {
	undoneCalls.length = 0;
	historyOf.clear();
	lineOwner.clear();
	checkpoints.clear();
	settling.clear();
	simSeenAt = 0;
	seq = 0;
}
