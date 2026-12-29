import { loadVRControls } from './vr/vrControlsLazy.js'; // play-diet-195 (svelte/store + the vrBootKeep.js list)
import { derived, get, writable } from 'svelte/store';
import { isLocked, isVRMode, vrOverride, vrPassthrough, globalScene } from '../stores/sceneStore';
// appStore is a LEAF (svelte/store and nothing else — sceneStore already pulls in more
// than it does), so this does not widen the cycle surface the note below is about.
import { showToast, loading } from '../stores/appStore';
import { sessionHost, snapshotAskedOf } from './connectionState'; // a leaf (stores + storage)
// 30 P0: the back-button marker goes through SvelteKit's shallow-routing entry, not a raw
// `history.pushState` — the router patches the raw call in dev with a "will conflict with
// SvelteKit's router" warning, and it is right: its own popstate handler reads the index
// keys only ITS pushState writes. `$app/navigation` is SSR-safe to IMPORT (only a CALL on
// the server throws, and the marker is only ever pushed from a browser play press).
// sk3: through shallowHistory.js — SvelteKit 3's `goto(..., { shallow: true })`, which is async.
import { afterShallowPush, currentShallowState, pushShallow } from './shallowHistory.js';
// 36-export: an exported game is an embed for its whole life too (a leaf, read once at eval)
import { exportConfig } from './export/exportBoot.js';
import { vrLeadsStartCard } from './hdri/hdriCore.js';
import { appUrl } from './playOrigin.js';
import { embedBoot, embedMode } from './playerPage.js';
import { safeStorage } from './safeStorage';
// 50 R1: a LEAF (svelte/store only) — the AR table's session is not a Play press
import { arTableActive } from './arTableState.js';
// phone-polish: the editor's Back stack steps aside while play owns Back (W4 below)
import { suspendBack } from './backStack.js';
import { mainContextReleased } from './render/view.js'; // a leaf
import { cinematicState } from './cinematic/cinematicStore.js'; // a leaf

// THE PLAY STATE MACHINE, lifted out of Controls.svelte so the play FAB, the FAB's
// right-click mode menu and (next) a keyboard shortcut all press the same button.
// It used to live as three private pieces of that component — the XR support probes,
// `checkPlay` and the exit-cooldown effect — which is why the FAB's GLYPH and its
// ACTION read two different sources: the glyph derived from
// `navigator.xr.isSessionSupported`, while the click SNIFFED threlte's private button
// label and localStorage. One decision lives here now; the label survives only as a
// safety guard (see `requestPlay`).
//
// The imports are deliberately sceneStore + svelte/store ONLY. shortcuts.js sits in
// history.js's import subtree, so anything reachable from here would have to be
// cycle-safe from there too — and this module is about to be imported from it.

/* ------------------------------------------------------------------ support ---- */

/** immersive-vr is available on this device (probe answer, false until it lands) */
export const vrSupported = writable(false);
/** immersive-ar — passthrough — is available on this device */
export const arSupported = writable(false);

// try/catch and not just .catch(): a runtime whose isSessionSupported THROWS
// synchronously would otherwise throw during this module's evaluation, and this
// module owns the play button — the one control the app cannot lose.
/** fix-play-link: settles once the immersive-vr probe has answered (at once when there is no probe)
 * @type {Promise<void>} */
let vrProbe = Promise.resolve();
try {
	const xr = typeof navigator === 'undefined' ? null : /** @type {any} */ (navigator).xr;
	vrProbe =
		xr?.isSessionSupported?.('immersive-vr')
			?.then((/** @type {boolean} */ ok) => vrSupported.set(!!ok))
			?.catch(() => vrSupported.set(false)) ?? Promise.resolve();
	xr?.isSessionSupported?.('immersive-ar')
		?.then((/** @type {boolean} */ ok) => arSupported.set(!!ok))
		?.catch(() => arSupported.set(false));
} catch {
	vrSupported.set(false);
	arSupported.set(false);
}

/**
 * WHAT a play press is about to do: a supported immersive session AND no desktop
 * override. `vrPassthrough` picks WHICH session kind is asked for, so it also picks
 * which support answer matters.
 *
 * `vrOverride` is a STRING ('true') or null in practice — Scene.svelte seeds it
 * straight from localStorage — so this is a TRUTHINESS test, never `=== true`.
 */
export const willEnterXR = derived(
	[vrPassthrough, vrSupported, arSupported, vrOverride],
	([$passthrough, $vr, $ar, $override]) => (($passthrough ? $ar : $vr) && !$override)
);

// play-diet-195: the VR controls are a lazy chunk (vrControlsLazy). They load the moment this device can enter a
// headset session -- the Enter VR / AR choice is shown -- so the press, which must stay synchronous for the
// browser to grant the session, normally finds them loaded (a late or failed load: Scene's onsessionstart).
willEnterXR.subscribe((xr) => {
	if (xr) loadVRControls().catch(() => {});
});

/** ...and that session is the passthrough (immersive-ar) one */
export const willEnterAR = derived(
	[willEnterXR, vrPassthrough],
	([$xr, $passthrough]) => $xr && !!$passthrough
);

/* --------------------------------------------------------------- embed (29-E) --- */

/**
 * `?embed=1` — this page is the thing INSIDE an <iframe> (the community Worker's
 * `/e/<id>` frames `/?s=<id>&play=1&embed=1`; roadmap 29 fork 4: no separate viewer
 * build). Embed mode hides everything that is editor chrome — the whole Menu tree
 * (sidebar, pill, panels, toasts), the editor windows, the dock inset — and keeps what a
 * player needs: the viewport, the play HUD, the touch controls, plus a small corner link
 * back to the same scene in the full app and a ▶ button to re-enter play after an Esc.
 *
 * Read ONCE at module evaluation and never written again: the cloud plugin clears the
 * query with `history.replaceState` as soon as it has read `?s=` (the reload-must-not-
 * re-load rule), so anything that asked `location.search` later would see nothing. This
 * module evaluates before the plugin loads (it is imported from shortcuts). Absent, or any
 * value but `1`, is exactly the old app — the flag is ADDITIVE.
 */
/** true for the whole life of a page opened with `?embed=1` — or of an EXPORTED game (36-export),
 *  which hides the same editor chrome and draws the same player chrome — or of any page on the
 *  separate play origin (69 T4: it is player-only, `$lib/playOrigin`) */
export { embedMode };
/** the `?s=<id>` the embed opened with ('' when none) — the corner link's target */
export const embedSceneId = embedBoot.scene;
/** 36-community (C4): the visit source and published build the frame was opened with ('' when none) */
export const embedSource = embedBoot.src;
export const embedBuild = embedBoot.build;
/** the same scene in the full app: `/?s=<id>`, or `/` when the embed carried no scene */
export function embedOpenUrl() {
	// 69 T4: from the play origin, the editor is on the app origin
	return appUrl(embedSceneId ? `/?s=${encodeURIComponent(embedSceneId)}` : '/');
}

/* ------------------------------------------------------------------ the exit --- */

// W3: THE FIXED WALL IS GONE. There used to be an `allowPlay` flag here holding play
// shut for a FLAT 2000ms after every exit, because Chromium refuses
// `requestPointerLock` for about a second after a USER-INITIATED Esc — "The user has
// exited the lock before this request was completed". Two things were wrong with
// paying for that here. It is the WRONG LAYER: the refusal belongs to the pointer
// lock, so the component that asks for the lock is what should cope with it
// (PointerLockControls retries on refusal now, ~275ms steps for up to 2.5s, and stops
// the instant the lock lands). And it is the WRONG PRICE: the ~1s refusal only
// applies to an Esc the USER pressed, so every other exit — a programmatic stop, the
// menu substate, a HUD button — paid two seconds for a browser rule it was never
// subject to. Pressing play now enters as fast as the engine allows, which is
// instant in the common case.
//
// The flag below is declared ABOVE the `isLocked` subscription at the foot of this
// file, which runs its callback SYNCHRONOUSLY at module evaluation (the module-level
// subscribe rule — a `let` read from below would TDZ-crash the SSR prerender).

// 21-F3 REJOIN, and all that survives of the cooldown: `isLocked === false` is a
// TRANSIENT that lives until the next macrotask (the settle below), and a press that
// lands inside that sliver must not be EATEN — the button doing nothing with no
// feedback is precisely the "I left play and could not get back in" report. It is
// replayed at the settle instead, which is now the whole of the deferral.
let playQueued = false;

/**
 * THE CANONICAL EXIT, for anything that is not a keystroke: the touch X, the Back button, a HUD quit button, the AI.
 * It ends Play itself and then lets go of the pointer. It used to leave the ending to the lock's own event wherever a
 * lock was held, but that event ends Play only for the lock Play took (PointerLockControls): with the mouse look of a
 * possessed object, which locks the page (possess.js), Play went on, and in a game it opened the menu instead.
 */
export function exitPlay() {
	if (get(isLocked) !== true) return;
	isLocked.set(false);
	if (typeof document !== 'undefined' && document.pointerLockElement) document.exitPointerLock();
}

/* ------------------------------------------------------ the back button (W4) --- */

// A phone has no Escape key, so the hardware Back button has to be a way out of play
// mode — and left alone it does the one thing a player never means by it: leaves the
// app, mid-game, losing the session. Entering play pushes ONE marker onto the history
// stack; a popstate while that marker is ours spends it on an exit instead; and any
// OTHER way out takes the marker back off, so the user's next real Back is theirs.
//
// Deliberately universal rather than gated on `(pointer: coarse)`. The browser's Back
// button and a trackpad's back-swipe exist on the desktop too, and "Back threw me out
// of the app while I was playing" is the same surprise there — while on a device with
// no history to go back to, pushing and popping our own entry is invisible.
//
// It is safe to pop because the marker is ALWAYS the top entry when we hold one: this
// app keeps no state in the URL and nothing else in it pushes history entries (grep), so
// nothing of the user's can be underneath ours. The flag is the whole guard — see
// `consumePlayMarker` for the double-pop it prevents.
//
// 30 P0: the entry is a SvelteKit SHALLOW entry (now `goto('', { shallow: true })`, via
// shallowHistory.js) — same url, same navigation index, so the router's popstate handler treats
// the Back that spends it as a state change and never navigates; our listener below still sees
// the popstate. `playMarkerState()` reads the state object off the current entry.
// sk3: the push is ASYNC in SvelteKit 3 (a few microtasks), so the flag goes up at once and the
// pop waits for the push in flight — an enter+exit in one tick used to be able to pop the
// user's real previous page otherwise. A refused push takes the flag back down.
let backMarker = false;
/** @type {object | null} which push the flag belongs to (a refusal of an older one must not lower it) */
let markerToken = null;

function pushPlayMarker() {
	if (backMarker || typeof history === 'undefined') return;
	const token = {};
	markerToken = token;
	backMarker = true;
	// the SAME url ('' resolves to the current one) with a state object: no
	// navigation, nothing to load, and `playMarkerState()` is a readable answer to
	// "is the marker up?". A sandboxed frame can refuse it (and the router refuses
	// before it has started); play simply keeps its normal exits.
	pushShallow({ tpPlay: true }).then((ok) => {
		if (!ok && markerToken === token) backMarker = false;
	});
}

/** the marker's state object as the router stored it on the CURRENT entry (test/debug view) */
export function playMarkerState() {
	return !!currentShallowState()?.tpPlay;
}

function consumePlayMarker() {
	if (!backMarker || typeof history === 'undefined') return;
	// cleared BEFORE the pop, because popping fires a popstate of our own — the handler
	// below then reads "not ours" and does nothing. Without this the exit that a Back
	// press just caused would pop a SECOND entry, i.e. the user's real previous page.
	backMarker = false;
	markerToken = null;
	afterShallowPush((ok) => {
		if (!ok) return; // never pushed: nothing of ours to pop
		try {
			history.back();
		} catch {
			/* nothing to go back to; the marker is spent either way */
		}
	});
}

/** was the marker pushed? (test/debug view — the state object is the user-visible half) */
export function playBackMarker() {
	return backMarker;
}

/* --------------------------------------------------------------- xr recovery --- */

// W3: `isVRMode` is set OPTIMISTICALLY, one line before the click that asks for the
// session, and that is deliberate — Scene arms the whole VR configuration off this
// store (it unmounts the transform gizmo and the Outline pass), so it has to be true
// before the first XR frame, not a beat after it. What was missing is the other half:
// nothing ever put it BACK. `sessionend` is the only reset in the app, and a
// requestSession that REJECTS fires no session events at all — threlte's XRButton
// swallows the rejection into an `onerror` prop no call site passed.
//
// Stuck-true is not cosmetic. `openViewportMenuAt` in Scene.svelte refuses while it
// holds, and that function is the ONE writer of the viewport and object context
// menus, so right-click, the touch long-press and the mobile "+" all go silently
// dead — which is the report, verbatim: deny the VR permission and the context menu
// stops working. Click-select, the gizmo, WASD navigation and focus go with it, and
// the app still LOOKS normal because `isLocked` was never touched.
//
// TWO recoveries, because there are two shapes of failure:
//   · `xrSessionFailed` is the DIRECT one — Controls hands it to both hidden buttons
//     as their `onerror`, so a denied permission answers in well under a second.
//   · the WATCHDOG covers what has no signal at all: XRButton returns SILENTLY
//     (without calling onerror) when its own support state is not 'supported', and a
//     click that never reaches a button reports nothing either.
// Scene's raw `sessionstart` both cancels the watchdog AND asserts `isVRMode` true,
// which is what makes the timer safe to fire while a permission prompt is still on
// screen: the reset is only ever undoing a GUESS, and a late accept re-arms VR from
// the event that actually knows.

const XR_START_TIMEOUT = 6000;
/** @type {any} */
let xrWatchdog = null;

function clearXRWatchdog() {
	if (xrWatchdog) clearTimeout(xrWatchdog);
	xrWatchdog = null;
}

/** a session really started — Scene calls this from the renderer's own event */
export function noteXRSessionStarted() {
	clearXRWatchdog();
	// 50 R1: an AR table is placed BEFORE anything plays — its own Play button runs sim-on-play
	if (arTableActive()) return;
	// the VR half of sim-on-play: only a session that REALLY started counts
	maybeSimOnPlay();
}

/** 50 R1: sim-on-play for a press that is not the play button's (the AR table's Play) */
export function simOnPlay() {
	maybeSimOnPlay();
}

/** a scene was travelled into: whoever is still playing gets its world, as pressing Play there gives it */
export function simOnArrival() {
	if (get(isLocked) === true || (get(isVRMode) && !arTableActive())) maybeSimOnPlay();
}

/* ------------------------------------------------------------- sim on play ---- */

/** 78 F11: the "walls will not stop you" notice, once per page */
let walkNoticeShown = false;

// 21-B B8: honour `scenePhysics.play.simOnPlay`. A game template asks for its physics
// to run the moment someone is IN the world — its whole rule surface (spawn nodes,
// sensor triggers, grab/throw) is a documented silent no-op without a stepping sim,
// and a menu screen cannot say "press P". The flag shipped in B1 and was written by
// the Inspector but honoured NOWHERE until now. This module is where every play entry
// already converges (the FAB, a keyboard shortcut, touch, and — via
// noteXRSessionStarted — a REAL immersive session; the optimistic isVRMode flip is
// deliberately not enough, since a denied permission would leave a sim running).
// START only, never stop: leaving play must not end the round for every peer still
// in it, and stopSimulation's transient-object sweep stays an explicit act.
// Dynamic imports for the reason shortcuts.js uses one: physics.js is history-family
// and this module is imported from shortcuts.
function maybeSimOnPlay() {
	Promise.all([import('./scenePhysics'), import('./physics'), import('./charController'), import('./playSettings')])
		.then(([sp, ph, cc, ps]) => {
			// 78-int: the walker holds still at Play entry until this says whether a world is coming (cc.expectWorld)
			const start = () => {
				cc.expectWorld?.('coming');
				// a start that was refused or failed builds no world: stop holding at once, not after the cap. One that gave
				// way to another player's start has the query world, as a run found at Play entry
				return Promise.resolve(ph.toggleSimulation({ play: true })).finally(() => {
					if (!ph.physicsRuntime() && !ph.playerWorldRuntime?.()) cc.expectWorld?.('none');
				});
			};
			const none = () => cc.expectWorld?.('none');
			const play = get(sp.scenePlay);
			// a sim already running anywhere (ours or a peer's) means there is nothing
			// to start — the quiet skip, never toggleSimulation's busy toast
			if (get(ph.simulating)) return none();
			// mac-play-walls-guest: a PEER steps the level's world, so ours is the query world built from our scene
			// (physics.playerWorldRuntime): the walker holds still until it has stepped, as for a world we start
			if (get(ph.remoteSimulating)) {
				cc.expectWorld?.('coming');
				ph.playerWorldRuntime?.();
				// mac-walls-load-hold: it settles like a start does: no query world once rapier is in (the run ended
				// meanwhile, or rapier failed) answers 'none' at once, never the 30 s net
				Promise.resolve(ph.warmup?.())
					.then(() => { if (!ph.playerWorldRuntime?.()) cc.expectWorld?.('none'); })
					.catch(() => cc.expectWorld?.('none'));
				return;
			}
			if (play.simOnPlay === true) return start();
			// 78 F11: A WALK LEVEL RUNS ITS WORLD BY ITSELF. Set to walk (or a walking Character
			// Controller) with nothing dynamic in it, the run is only the player's world — walls,
			// floors, sensors — so it starts with no flag: without it the walker stood on the flat
			// ground plane and went through every wall. A scene WITH dynamic bodies keeps the
			// author's choice (the flag), and Play says why walls do not stop you.
			const walking = play.grounded === true || get(cc.charControl)?.mode === 'walk';
			if (!walking) return none();
			// a module's play contract owns its world (the dungeon walks its own raster)
			if (ps.playPublishers(get(globalScene)).length) return none();
			if (!ph.sceneHasDynamicBodies()) return start();
			none();
			if (!walkNoticeShown) {
				walkNoticeShown = true;
				showToast('Physics is not running, so walls will not stop you here. Turn on "Start the simulation when play mode opens" (Scene, Physics) or press P.');
			}
		})
		.catch(() => {
			/* physics failing to load must never take the play button down */
			import('./charController').then((cc) => cc.expectWorld?.('none')).catch(() => {});
		});
}

/** the session request failed (or was denied): undo the optimistic mode switch */
export function xrSessionFailed() {
	clearXRWatchdog();
	if (get(isVRMode) !== true) return;
	isVRMode.set(false);
	// only the DIRECT path says anything: at the timeout we cannot tell a refusal
	// from a prompt the user has not answered yet, and a toast claiming failure over
	// a live permission dialog would be a lie.
	showToast('Could not start the immersive session. Still in the editor.');
}

/* ------------------------------------------------------------------ the press -- */

/**
 * The one entry point. Enters an immersive session when that is what this press
 * means, and desktop play otherwise.
 *
 * It must stay SYNCHRONOUS on the XR path: `requestSession` is only granted inside
 * the user gesture that asked for it, so nothing here may await. The one exception is the
 * Cinematic view (afterCinematic): the session cannot start before the view is off.
 */
// play-start-choice: the EDITOR's start rule (playHere.editorStart: this device's "Play starts from", the "Start at"
// pick, no start point = where I am) is asked by an ordinary press; registered, so this module does not import playHere
/** @type {((opts: {flat?: boolean}) => boolean) | null} */
let editorStart = null;
/** @param {((opts: {flat?: boolean}) => boolean) | null} fn */
export function registerEditorStart(fn) {
	editorStart = fn;
}

/** the click that asks for the session @param {HTMLElement} aimed */
function askForSession(aimed) {
	isVRMode.set(true);
	// W3: arm the safety net BEFORE the click, so a button that returns without
	// asking for anything is covered too (see the xr recovery note above).
	clearXRWatchdog();
	xrWatchdog = setTimeout(() => {
		xrWatchdog = null;
		// a real session cancelled this timer; reaching here means none started
		if (get(isVRMode) === true) isVRMode.set(false);
	}, XR_START_TIMEOUT);
	aimed.click();
}

let leavingView = false;
/** The Cinematic view holds the graphics card, and a headset session was refused while it did. It goes off first; the press
 * still counts for a few seconds, so mostly the session is asked for by itself. @param {() => void} ask */
async function afterCinematic(ask) {
	if (leavingView) return;
	leavingView = true;
	try {
		const { leaveForHeadset } = await import('./cinematic/cinematicState.js');
		if (await leaveForHeadset()) ask();
		else showToast('The Cinematic view had to be turned off first. Press Play again to enter the headset.');
	} finally {
		leavingView = false;
	}
}

export function requestPlay(/** @type {{flat?: boolean, asIs?: boolean}} */ opts = {}) {
	// 36-export: `flat` = play on the screen even where a headset session is available — what
	// an AUTOPLAY does (no gesture, so an XR request would be refused anyway); the player's own
	// ▶ / Enter VR presses go through the XR branch as before
	if (!opts.flat && get(willEnterXR) && typeof document !== 'undefined') {
		// Both hidden XR buttons are mounted permanently (Controls.svelte), so the aimed
		// one is already in the DOM even when the preference was flipped by the menu item
		// that is calling us — there is no remount to wait for.
		const aimed = /** @type {HTMLElement | null} */ (
			document.querySelector(get(vrPassthrough) ? '#vrButtonAr button' : '#vrButtonVr button')
		);
		// The label test is BELT AND BRACES, not the decision. threlte writes
		// 'Enter VR' / 'Enter AR' only while a session can be STARTED, and flips it to
		// 'Exit …' once one runs — clicking THAT would leave the session we were asked to
		// enter — and to a not-supported text when its own probe says no. The probes
		// above decide; this refuses a click that would do the wrong thing.
		if (aimed && (aimed.textContent ?? '').trim().startsWith('Enter')) {
			if (get(cinematicState).mode !== 'off' || mainContextReleased()) void afterCinematic(() => askForSession(aimed));
			else askForSession(aimed);
			return;
		}
	}
	// already in play — a second press is not a re-entry
	if (get(isLocked) === true) return;
	// 21-F3: `isLocked === false` is the transient the exit path writes and the
	// subscription below settles to null on the next macrotask. Setting `true` on top of
	// it would be read by nobody (the settle would overwrite it), so REMEMBER the press
	// and let the settle replay it — a wait measured in one macrotask, not in seconds.
	if (get(isLocked) === false) {
		playQueued = true;
		return;
	}
	if (get(isLocked) === null && sceneStillComing()) return playWhenHere(opts);
	startPlay(opts);
}

/** the press itself, once nothing stands in its way @param {{flat?: boolean, asIs?: boolean}} opts */
function startPlay(opts) {
	// play-start-choice: an ordinary press in the editor may start a round from the view or a picked start instead (it
	// comes back through here with `asIs`); published, play links, guests, VR and fly scenes say no inside
	if (!opts.asIs && get(isLocked) === null && editorStart?.({ flat: opts.flat })) return;
	// NOTE for whoever tidies this: `isLocked` is `writable(null)`, so TS infers
	// Writable<null> and every `.set(true)` in the app reads as an error — twelve of
	// them sit in PointerLockControls alone. This one MOVED here with the code and is
	// part of the 385 baseline. Casting it away locally would drop the count to 384;
	// the real fix is a JSDoc annotation on the store, which moves the baseline by a
	// dozen and belongs in its own change.
	if (get(isLocked) === null) isLocked.set(true);
}

/** how long a press waits for a host that has not begun to answer (one that withholds its scene never does) */
const HOST_ANSWER_WAIT = 8000;
/** a double click is one press; a later one means "start now" */
const SECOND_PRESS_MS = 1000;
/** the press that waits for the scene @type {{timer: ReturnType<typeof setInterval>, at: number} | null} */
let sceneWait = null;

/** the host was asked for its objects and has not begun to send them */
const hostNotAnswered = () => snapshotAskedOf(get(sessionHost) ?? '');
/** We joined somebody and their objects are asked for or on their way in. */
const sceneStillComing = () => get(loading).length > 0 || hostNotAnswered();

/**
 * A guest's Play in the first moments of a join started the round on half a scene: On Play start fired and Spawn dealt
 * before their objects were here, so the round never ran. The press is kept and played once the scene is in. (Not the
 * XR press: a headset session is granted only inside its gesture.) A batch that stops coming closes itself.
 * The way out of a scene that never finishes: a second press starts with what is here. Leaving the session (or losing
 * its host) drops the press.
 * @param {{flat?: boolean, asIs?: boolean}} opts
 */
function playWhenHere(opts) {
	const endWait = () => {
		clearInterval(sceneWait?.timer);
		sceneWait = null;
	};
	if (sceneWait) {
		if (Date.now() - sceneWait.at < SECOND_PRESS_MS) return;
		endWait();
		return startPlay(opts);
	}
	const at = Date.now();
	const host = get(sessionHost);
	showToast('The scene is still arriving. Play starts when it is here. Press Play again to start now.');
	const timer = setInterval(() => {
		if (get(isLocked) !== null || (host && !get(sessionHost))) return endWait();
		if (get(loading).length > 0 || (hostNotAnswered() && Date.now() - at < HOST_ANSWER_WAIT)) return;
		endWait();
		startPlay(opts);
	}, 100);
	sceneWait = { timer, at };
}

/**
 * fix-play-link — WHAT A SCENE THAT JUST LANDED DOES BY ITSELF (no gesture): a play link's
 * `play=1`, the Welcome card's "Play a game", an exported game. It plays FLAT on a screen — and on
 * an XR-CAPABLE device it does NOT play at all: flat play hides the start card, and the start card
 * holds Enter VR, the one press that can open a headset session (it needs that gesture). The Quest
 * 3 device-lab run found a play link that went straight to flat play with no way into VR but Exit.
 * Waits for the immersive-vr probe (bounded: a runtime whose probe never settles counts as no XR).
 * @returns {Promise<boolean>} true when it started play
 */
export async function autoPlay() {
	await Promise.race([vrProbe, new Promise((r) => setTimeout(r, AUTOPLAY_PROBE_WAIT))]);
	if (get(vrSupported) && vrCardWanted()) return false;
	// 92 (GC1): a game with a title screen opens on it — the start card draws the title, whose Play /
	// Continue is the gesture (the gate is registered by gameShellWire: playMode stays a leaf)
	if (autoPlayGate()) return false;
	requestPlay({ flat: true });
	return true;
}
/** The start card waits for an Enter VR press only where that press is likely: never in an export with its VR
 * button off, and not on a phone when the game opens on a screen of its own (two menus in a row). */
function vrCardWanted() {
	if (exportConfig && !exportConfig.vrButton) return false;
	return typeof navigator === 'undefined' || vrLeadsStartCard(navigator.userAgent) || !ownStartScreen();
}
let ownStartScreen = () => false;
/** @param {() => boolean} fn does the game's own HUD have a screen for the menu state? (gameShellWire) */
export function registerOwnStartScreen(fn) {
	ownStartScreen = typeof fn === 'function' ? fn : () => false;
}
const AUTOPLAY_PROBE_WAIT = 2000;
/** 92 (GC1): true = autoPlay stands down (the game opens on its title screen) */
let autoPlayGate = () => false;
/** @param {() => boolean} fn */
export function registerAutoPlayGate(fn) {
	autoPlayGate = typeof fn === 'function' ? fn : () => false;
}

/* ------------------------------------------------------------- play as… ---- */

/**
 * The play button's MODE choice, written in one place for both play buttons (the desktop FAB's
 * right-click menu and the phone bar's Play long press). Each half moves its store and its key
 * together. 41b H7: 'screen' and 'vr'/'ar' are both WRITTEN (`'true'` / `'false'`) — an absent key
 * is the device's default (`readVrOverride`), and a phone's default is the screen.
 * @param {'screen' | 'vr' | 'ar'} mode
 */
export function choosePlayAs(mode) {
	vrOverride.set(mode === 'screen');
	safeStorage.setItem('vrOverride', mode === 'screen' ? 'true' : 'false');
	if (mode === 'screen') return;
	vrPassthrough.set(mode === 'ar');
	safeStorage.setItem('vrPassthrough', mode === 'ar' ? 'true' : 'false');
}

/**
 * The "Play as" rows both play buttons' menus open with: each row writes the choice and enters
 * it in the same gesture (the hidden XR buttons are mounted, so `requestPlay` can still ask for a
 * session inside it). The checked row is what a plain press does now — which is also what the
 * button's glyph shows (a triangle, a headset, the headset with A and R).
 */
export function playAsItems() {
	const xr = get(willEnterXR);
	const ar = get(willEnterAR);
	const vrOk = get(vrSupported);
	const arOk = get(arSupported);
	return [
		{ section: 'Play as' },
		{
			label: 'Play (desktop)',
			checked: !xr,
			action: () => {
				choosePlayAs('screen');
				requestPlay();
			}
		},
		{
			label: 'Enter VR',
			checked: xr && !ar,
			disabled: !vrOk,
			tooltip: vrOk ? 'Immersive VR: the scene replaces your view' : 'No immersive-vr support detected',
			action: () => {
				choosePlayAs('vr');
				requestPlay();
			}
		},
		{
			label: 'Enter AR passthrough',
			checked: ar,
			disabled: !arOk,
			tooltip: arOk ? 'Mixed reality: the scene composites over your room' : 'No immersive-ar (passthrough) support detected',
			action: () => {
				choosePlayAs('ar');
				requestPlay();
			}
		}
	];
}

// The exit settle, formerly Controls' `$effect`. `isLocked === false` is what the exit
// path writes; it becomes null here, on the very next macrotask. Nothing waits any
// longer than that — see the W3 note above.
if (typeof window !== 'undefined') {
	// W4: a Back press is only ours while the marker is up, and it is only up while
	// playing. Anything else — a genuine navigation, a popstate from another page's
	// entry — falls straight through and behaves as it always did.
	window.addEventListener('popstate', () => {
		if (!backMarker) return;
		backMarker = false;
		exitPlay();
	});

	// phone-polish: Back closes the top editor surface (backStack.js) EXCEPT while playing and on
	// player-only pages, where W4 keeps today's behaviour. Suspended from the first `true`
	// until the exit has settled (`null`), so the transient `false` never re-pushes a marker
	// under play's own back() still on its way.
	embedMode.subscribe((on) => suspendBack('player', !!on));
	isLocked.subscribe((v) => suspendBack('play', v === true || v === false));
	isLocked.subscribe((v) => {
		// W4: the marker follows the state, not the button, so every entry gets one and
		// every exit spends one — Escape, the ✕, a HUD quit, a peer-driven stop. This
		// runs synchronously at module evaluation with the initial `null`, which is a
		// consume of a marker nobody pushed: a no-op by the flag.
		if (v === true) {
			pushPlayMarker();
			// desktop/touch half of sim-on-play (the VR half is noteXRSessionStarted)
			maybeSimOnPlay();
		} else consumePlayMarker();

		if (v !== false) return;
		// NEVER write a store from inside its own subscriber (flush loop) — hop out of
		// the notification first. It costs one macrotask and no semantics: every reader
		// of the transient `false` already treats it as "not playing, not ready yet".
		setTimeout(() => {
			if (get(isLocked) === false) isLocked.set(null);
			// 21-F3: honour a press made during the transient. Through `requestPlay`, not a
			// bare store write, so the XR branch and the guards above still decide.
			if (playQueued) {
				playQueued = false;
				requestPlay();
			}
		}, 0);
	});
}
