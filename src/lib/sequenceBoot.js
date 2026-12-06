// boot-diet-195 — the boot's door to the Timeline PLAYER. sequencePlayer (the runs: shots, clips, audio,
// events, captions of a playing sequence) is a lazy module, off the boot of both pages. The boot keeps
// only what it reads before any sequence exists: the transport stores (the Timeline card, the editor),
// the frame tick (a no-op until the player is there) and the start, which loads the player the first
// time the scene holds a sequence (a load, a peer, the Timeline's New). flowRuntime primes the same
// import after boot for the Play Sequence node, so the first sequence usually finds it loaded.
//
// The same door holds SEQUENCE SYNC (sequenceSync + sequenceMergeJoin: a peer's document merged, the
// late joiner's full state, a local write's broadcast and undo step), loaded with the player. Until it is
// there, the door keeps every call IN ORDER and hands them over on load; a scene without sequences never
// needs it (an empty map is neither sent nor merged).
//
// Behaviour is the player's own: start() hands it the Play state it would have seen when the first
// sequence arrived, so an autoplay sequence of a scene loaded just before Play still starts on Play.
import { writable, get } from 'svelte/store';
import { sequences, registerSequenceBroadcast, registerSequenceHistory } from './sequences';
import { isLocked } from '../stores/sceneStore';

/**
 * The transport of every sequence that played or was scrubbed (sequencePlayer re-exports it).
 * `t` of a stopped sequence is the PARKED (scrubbed) position.
 * @type {import('svelte/store').Writable<Record<string, {t: number, playing: boolean, mode: string}>>}
 */
export const seqTransport = writable({});

/** LOCAL pref: the editor's scrub/preview looks through the shots */
export const previewShots = writable(true);

/** item ids the preview crossed, with when (the editor's marker flash) */
export const seqFlash = writable(/** @type {Record<string, number>} */ ({}));

/** @type {any} */
let player = null;
/** @type {Promise<any> | null} */
let loading = null;

/** the player module (one load, shared) */
export function loadSequencePlayer() {
	return (loading ??= import('./sequencePlayer'));
}

/** sequencePlayer's module body calls this (the Timeline or flowRuntime may import it first) @param {any} m */
export function adoptSequencePlayer(m) {
	player ??= m;
}

/** Scene's frame: the running sequences (none before the player is there) */
export function tickSequences() {
	player?.tickSequences();
}

let started = false;

/** App / PlayApp mount: start the player with the first sequence the scene holds. */
export function startSequencePlayer() {
	if (started) return;
	started = true;
	/** @type {(() => void) | null} */
	let stop = null;
	let done = false;
	stop = sequences.subscribe((all) => {
		if (done || !all || !Object.keys(all).length) return;
		done = true;
		// the Play state as the player would have last seen it (its isLocked subscriber ran from boot):
		// a Play pressed while the module loads is then a change it acts on (autoplay), as before
		const lockedThen = get(isLocked) === true;
		void loadSequencePlayer().then((m) => m.startSequencePlayer({ locked: lockedThen }));
		void loadSequenceSync();
		queueMicrotask(() => stop?.()); // after subscribe() has returned it
	});
}

// ---- sequence sync ------------------------------------------------------------------------------

/** @type {any} */
let sync = null;
/** @type {Promise<any> | null} */
let syncLoading = null;
/** calls made before the module was there, in order @type {((m: any) => void)[]} */
const waiting = [];

/** load sequenceSync (it adopts itself below when it evaluates, whoever imported it first) */
export function loadSequenceSync() {
	return (syncLoading ??= import('./sequenceSync'));
}

/** sequenceSync's module body calls this: started (its own hooks replace the door's), then every waiting
 * call in order, synchronously, before any other code can reach the module @param {any} m */
export function adoptSequenceSync(m) {
	if (sync) return;
	sync = m;
	if (syncWired) m.startSequenceSync();
	while (waiting.length) /** @type {(m: any) => void} */ (waiting.shift())(m);
}

/** @param {(m: any) => void} call */
function viaSync(call) {
	if (sync) return call(sync);
	waiting.push(call);
	void loadSequenceSync();
}

let syncWired = false;

/** App / PlayApp mount: a local write's broadcast + undo step go through the door until the module is there. */
export function startSequenceSync() {
	if (syncWired) return;
	syncWired = true;
	if (sync) return sync.startSequenceSync();
	registerSequenceBroadcast((id, doc) => viaSync((m) => m.localBroadcast(id, doc)));
	registerSequenceHistory((id, before, after) => viaSync((m) => m.localHistory(id, before, after)));
}

// peerHandler's sequence messages
/** @param {any} data */
export const applyRemoteSequence = (data) => viaSync((m) => m.applyRemoteSequence(data));
/** @param {any} data */
export const applyRemoteSequenceDelete = (data) => viaSync((m) => m.applyRemoteSequenceDelete(data));
/** @param {any} data */
export const applyRemoteSequences = (data) => viaSync((m) => m.applyRemoteSequences(data));
/** a late joiner's full state: nothing to send while the scene holds no sequence @param {string} peerId */
export function sendSequences(peerId) {
	if (!sync && !Object.keys(get(sequences) ?? {}).length) return;
	viaSync((m) => m.sendSequences(peerId));
}
