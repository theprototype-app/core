// THE LOADING SCREEN'S ONE STORE. Everything that draws load progress (the play link's full screen,
// the editor's slim line, a guest's line) reads `loadView`; everything that must stay quiet until
// the start (HUD, sounds, timers, auto play) reads `loadHeld`. LOCAL: never replicated or saved.
//
// Sources: the scene file and its objects (`sceneLoad`), a guest's objects as the host announces
// them (`loading` / `loadingcount`), pack pieces still standing as placeholder boxes (packRefs),
// then the sky and the first whole pictures. The numbers and rules are loadProgress.js (pure).
import { writable, get } from 'svelte/store';
import { Box3 } from 'three';
import { sceneLoad } from '../sceneLoader';
import { loading, loadingcount } from '../../stores/appStore';
import { globalRenderer, globalCamera } from '../../stores/sceneStore';
import { hdriStatus } from '../hdri/skyEnv.js';
import { frameCount } from '../render/view.js';
import { placeholderStubObjects, stubLoadInfo } from '../packRefs';
import { placeholderBoxOf } from '../placeholders';
import { currentSpawn } from '../playSpawn';
import { loadView, loadHeld, isHeld, releaseLoad, whenLoadReleased } from './loadHold.js';
import { createLoadProgress, loadInput, holdsStart } from './loadProgress.js';

export { loadView, loadHeld };

const TICK_MS = 100;
/** a pause between "nothing loads" and "the picture": a guest's objects are announced a moment after the join */
const SETTLE_MS = 150;
/** whole pictures drawn after all stands (a tick that finds the count moved saw at least one whole
 * picture: a picture is drawn in one go, however many passes it counts) */
const PICTURES = 2;
/** a line without a hold never waits longer for pictures: a view that is not drawn (a window
 * maximized over it, a hidden tab) has none to wait for */
const PICTURE_MAX_MS = 3000;
const FAILED_SHOWN_MS = 8000;

let seen = false;
/** @type {ReturnType<typeof createLoadProgress> | null} */
let progress = null;
/** @type {any} */
let timer = null;
/** @type {any} */
let endTimer = null;
let settledAt = 0;
let frameMark = 0;
let pictures = 0;
let pictureAt = 0;
const box = new Box3();

const now = () => performance.now();
/** moves with every picture of the main view, whoever draws it (the Cinematic view has its own renderer) */
const frame = () => frameCount(/** @type {any} */ (get(globalRenderer)));

function startPoint() {
	const spawn = currentSpawn();
	if (spawn) return spawn.position;
	const p = /** @type {any} */ (get(globalCamera))?.position;
	return p ? [p.x, p.y, p.z] : [0, 0, 0];
}

/** pieces that do not stand yet: how many, how many of them near the start, and the names that gave
 * up. A file that gave up and is asked for AGAIN (any scene change refills the empty pieces) still
 * counts as given up until it arrives. With no scene load running, only a piece whose refill is at
 * work is waited for: nothing else would ever answer.
 * @param {boolean} loadRuns */
function pieces(loadRuns) {
	const start = startPoint();
	let missing = 0;
	let near = 0;
	/** @type {string[]} */
	const failed = [];
	for (const stub of placeholderStubObjects()) {
		const info = stubLoadInfo(stub);
		if (!info) continue;
		missing++;
		if (info.load?.gaveUp) failed.push(stub.name || info.item);
		else if (loadRuns || info.filling) {
			// the box its placeholder covers (a hollow piece has no shape of its own yet)
			const b = placeholderBoxOf(stub);
			box.min.set(b[0], b[1], b[2]);
			box.max.set(b[3], b[4], b[5]);
			stub.updateWorldMatrix(true, false);
			box.applyMatrix4(stub.matrixWorld);
			if (holdsStart([...box.min.toArray(), ...box.max.toArray()], start)) near++;
		}
	}
	return { missing, near, failed };
}

function count() {
	const job = get(sceneLoad);
	const guestLeft = /** @type {any[]} */ (get(loading)).length;
	const guestTotal = guestLeft ? Number(get(loadingcount)) || 0 : 0;
	if (job || guestLeft) seen = true;
	const { missing, near, failed } = pieces(!!job);
	// the play screen lets go when the ground and all near the start stand (far pieces come later);
	// a line without a hold goes on until the last piece
	// (held, it waits for the near ones also when the scene load itself is over)
	const stands = isHeld() ? near === 0 : !job || missing === failed.length;
	const quiet = !guestLeft && (!job || job.phase === 'models') && stands;
	const t = now();
	if (!quiet) settledAt = 0;
	else if (!settledAt) {
		settledAt = t;
		pictureAt = 0;
	}
	const settled = quiet && t - settledAt >= SETTLE_MS;
	const f = frame();
	if (settled && !pictureAt) {
		pictureAt = t;
		pictures = 0;
	} else if (pictureAt && f !== frameMark) pictures++;
	frameMark = f;
	const skyDone = get(hdriStatus).state !== 'loading';
	// the wait for pictures starts when the sky is there
	if (pictureAt && !skyDone) {
		pictureAt = t;
		pictures = 0;
	}
	const pictureReady = settled && skyDone && (pictures >= PICTURES || (!isHeld() && t - pictureAt >= PICTURE_MAX_MS));
	if (!progress) progress = createLoadProgress(t);
	const view = progress.update(loadInput({ job, missing, guestLeft, guestTotal, settled, seen, pictureReady, failed }), t);
	if (view.step === 'done' && !isHeld()) {
		// a line names what never came for a while, then goes by itself
		if (!view.failed.length) return rest();
		loadView.set(view);
		stop();
		endTimer = setTimeout(rest, FAILED_SHOWN_MS);
		return;
	}
	loadView.set(view);
	// held: the end stays up (its failed names, its Start) until releaseLoad()
	if (view.step === 'done') stop();
}

let warned = false;
/** Runs from a timer, where nobody catches a throw: a fault in the count ENDS the wait (the play
 * page starts, a line goes) instead of leaving the screen for ever without its Start anyway. */
function tick() {
	try {
		count();
	} catch (e) {
		if (!warned) console.warn('The loading screen ended early:', e);
		warned = true;
		if (isHeld()) releaseLoad();
		rest();
	}
}

function stop() {
	clearInterval(timer);
	timer = null;
}

function rest() {
	stop();
	clearTimeout(endTimer);
	endTimer = null;
	progress = null;
	seen = false;
	settledAt = 0;
	pictureAt = 0;
	loadView.set(null);
}

function wake() {
	if (timer) return;
	if (endTimer) rest();
	timer = setInterval(tick, TICK_MS);
	// after the caller's own writes (a guest's list is set a line before its count)
	queueMicrotask(tick);
}

/** after the start: what still loads far away goes on as a line, where a line is drawn */
function released() {
	rest();
	if (get(sceneLoad) || /** @type {any[]} */ (get(loading)).length) wake();
}

/** The play page's load came to its end by another road (a join, nothing to load): the end may be said. */
export function markLoadSeen() {
	seen = true;
}

let started = false;
/**
 * @param {{hold?: boolean}} [opts] hold = the play page (held by loadHold.js until the start): the end stays up
 */
export function startLoadGate(opts = {}) {
	if (started || typeof window === 'undefined') return;
	started = true;
	if (opts.hold && isHeld()) {
		wake();
		void whenLoadReleased(false).then(released);
	}
	sceneLoad.subscribe((job) => job && wake());
	loading.subscribe((/** @type {any[]} */ list) => {
		if (!list.length) return;
		wake();
		seen = true; // it may be over before the first tick (all of it here already): the line must still find its end
	});
}
