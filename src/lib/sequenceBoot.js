// boot-diet-195 — the boot's door to the Timeline PLAYER. sequencePlayer (the runs: shots, clips, audio,
// events, captions of a playing sequence) is a lazy module, off the boot of both pages. The boot keeps
// only what it reads before any sequence exists: the transport stores (the Timeline card, the editor),
// the frame tick (a no-op until the player is there) and the start, which loads the player the first
// time the scene holds a sequence (a load, a peer, the Timeline's New). flowRuntime primes the same
// import after boot for the Play Sequence node, so the first sequence usually finds it loaded.
//
// Behaviour is the player's own: start() hands it the Play state it would have seen when the first
// sequence arrived, so an autoplay sequence of a scene loaded just before Play still starts on Play.
import { writable, get } from 'svelte/store';
import { sequences } from './sequences';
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
	return (loading ??= import('./sequencePlayer').then((m) => (player = m)));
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
		queueMicrotask(() => stop?.()); // after subscribe() has returned it
	});
}
