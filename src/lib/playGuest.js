// A VIEWER PLAYS THE HOST'S GAME — the wired half: this peer's world, handed to the pure gate.
//
// The rules live in playGuestGate.js (read its header first). Here is only where each fact comes from,
// and every one is THIS peer's own: the roles plugin's policy, the play presence it already holds, the
// room it stands in, the avatar it draws for the sender, its own pickup registry and its own graph.
// peerHandler calls three things: `admitPlayGuest` when the roles gate refused a message,
// `playGuestPose` when a peer's pose landed, `playGuestLeave` when a peer is gone.

import { isLocked } from '../stores/sceneStore';
import { playGuestPolicy, playGuestPolicyInstalled } from './cloudHooks';
import { playModeOf } from './gamePresence';
import { sameRoomOrUnknown } from './peerScenes';
import { chargePlayGuest } from './peerRateGate';
import { peerPoseOf } from './geometries.svelte';
import { kitPickupTouchFacts } from './kit/runtime';
import { playerContactFacts, triggerStampAge } from './flowRuntime';
import { PLAY_GUEST_TYPES } from './playGuestTypes';

// boot-diet-190-fix — THE GATE LOADS WHEN THIS PEER ENTERS PLAY WITH A POLICY (claude:9's security rule, binding).
// The boot keeps only the type check and this loader; the verdict tables (playGuestGate.js) load when THIS peer
// is in Play and a play-guest policy is installed (or the policy arrives while in Play), never at a viewer's
// first message. Until the gate is loaded a refused message is dropped exactly as on v1.89.2 (null: no queue,
// no default allow); a failed load stays closed and is tried again at the next Play. The gate starts at LOAD
// time when this peer is still in Play (stamps before it stay refused); a Stop before the load finishes means
// it does not open.
const world = {
	now: () => performance.now(),
	isGuest: playGuestPolicy,
	peerPlaying: (/** @type {string} */ peerId) => playModeOf(peerId) === 'playing',
	sameScene: sameRoomOrUnknown,
	charge: chargePlayGuest,
	body: peerPoseOf,
	pickup: kitPickupTouchFacts,
	contact: playerContactFacts,
	stampAge: triggerStampAge
};

/** @type {ReturnType<import('./playGuestGate').createPlayGuestGate> | null} */
let gate = null;
let playing = false;
let policy = false;
let loading = false;
/** the load failed in THIS Play: closed, tried again at the next Play */
let failed = false;

const load = () => {
	if (gate || loading || failed || !playing || !policy) return;
	loading = true;
	import('./playGuestGate').then(
		(m) => {
			loading = false;
			gate = m.createPlayGuestGate(world);
			if (playing) gate.start();
		},
		(error) => {
			loading = false;
			failed = true;
			console.error('play guest gate: it did not load; guests stay refused until the next Play', error);
		}
	);
};

// the gate is open exactly while THIS peer is in Play (`true`; Interact and the editor are not Play)
isLocked.subscribe((locked) => {
	const was = playing;
	playing = locked === true;
	if (playing && !was) failed = false; // a new Play: a failed load is tried again
	if (gate) playing ? gate.start() : gate.stop();
	else load();
});
playGuestPolicyInstalled.subscribe((on) => {
	policy = on;
	load();
});

/**
 * The second look at a message the roles gate refused. Returns the REBUILT message to apply in its
 * place, or null: dropped, as it always was. `retry` re-sends the SAME object through the receive
 * chain once, when the sender's next pose lands (a contact that was only too far away).
 * @param {string} peerId the connection's peer @param {any} data @param {() => void} retry
 * @returns {any | null}
 */
export function admitPlayGuest(peerId, data, retry) {
	if (!data || !PLAY_GUEST_TYPES.has(data.type) || !gate?.open()) return null;
	try {
		return gate.admit(peerId, data, retry);
	} catch {
		return null; // a world read that throws admits nothing
	}
}

/** a pose of this peer landed @param {string} peerId */
export function playGuestPose(peerId) {
	gate?.poseArrived(peerId);
}

/** this peer left the session @param {string} peerId */
export function playGuestLeave(peerId) {
	gate?.leave(peerId);
}

/** a test seam and the diagnostics line: what the gate was asked and what it answered */
export const playGuestStats = () => gate?.stats() ?? null;
/** test seam: is the gate loaded (boot-diet-190-fix) */
export const playGuestGateLoaded = () => !!gate;
