// 34 R2 (T3) — THE KIT IN THE APP: core.js's host, bound to the live session.
//
//   clock      sessionNow() — the session's synced clock, so a stamp means the same moment on
//              every peer (25-E; every wire stamp uses it)
//   wire       the mesh broadcast (`peers.send`), and `receiveKitMessage` from the dispatcher;
//              a joiner gets `kitPayload()` in the handshake (the gameStatePayload shape)
//   authority  kit/authority.js over the OPEN connections, no session host, and the physics
//              initiator — the same peer 31-towers and football already pick (initiator, else
//              the lowest id), so a game ported to the kit keeps its authority (QUESTIONS #1)
//   storage    gameStorage under `tp:kit:<key>` (safeStorage; LOCAL, never replicated)
//   game       core's game singleton (gameState.js), which the K3 shell, HUD showWhile screens
//              and every Set Game State node already read — kit.round DRIVES it
//   emit       an event the authority witnessed pulses the matching `kit-<piece>-<event>`
//              nodes ONCE, replicated (fireModuleTrigger)
//
// One kit per app (the game singleton's lifetime). Reached from flowRuntime / moduleSDK /
// peerHandler through PRIMED dynamic imports where a static edge would close a cycle; this file
// itself imports only leaves.

import * as THREE from 'three';
import { get } from 'svelte/store';
import { globalCamera, objectsGroup } from '../../stores/sceneStore';
import { gameFeelActive } from '../gameFeel';
import { peers, userdata } from '../../stores/appStore';
import { sessionNow } from '../sessionClock';
import { readStored, writeStored } from '../gameStorage';
import { gameState, setGameState, commitGameState } from '../gameState';
import { pickAuthority } from './authority.js';
import { gameIdentity } from '../gameIdentity';
import { currentGameId } from '../gameSettings';
import { rolesInfo } from '../cloudHooks';
import { peerFacts } from '../inviteStore';
import { createKit, KIT_DOC, KIT_REQ } from './core.js';
import { KIT_PIECES } from './index.js';
import { kitNodeType } from './spec.js';
import { entitiesOfKit } from './entityHub.js';
import { log } from '../diagnostics';
import { walkReader } from '../walkPath.js';

export { KIT_DOC, KIT_REQ };

/** physics + flowRuntime, primed (both sit in history's import family) */
/** @type {any} */ let physicsRef = null;
/** @type {any} */ let flowRef = null;
export function primeKitRuntime() {
	import('../physics').then((m) => (physicsRef = m)).catch(() => {});
	import('../flowRuntime').then((m) => (flowRef = m)).catch(() => {});
	// 93 LP0: the scene's Levels table defines kit.levels on every peer (78 F19: nodes need no module code)
	import('../gameLevels/runtime.js').then((m) => m.installLevelsRuntime()).catch(() => {});
	// the K3 pause menu's Restart restarts a kit round (a game using kit.round needs no hook of
	// its own); a game that never started one is left alone. Dynamic: gameShell reaches
	// playSettings, which reads this file.
	import('../gameShell')
		.then((m) => {
			if (restartHooked) return;
			restartHooked = true;
			m.onGameRestart(() => {
				// only a round that is running or just ended: from the menu there is nothing to restart
				if (kit.impls.round?.number?.() > 0 && kit.impls.round.phase() !== 'menu') kit.impls.round.restart();
			}, '');
			// kit.levels publishes its table to the shell's level picker (desktop + the VR board)
			kit.impls.levels?.extra?.attachShell?.((/** @type {any} */ spec, /** @type {string} */ owner) => m.setGameLevels(spec, owner));
		})
		.catch(() => {});
}
let restartHooked = false;

const me = () => /** @type {any} */ (get(peers))?.peer?.id ?? null;
/** the peers whose data channel is OPEN (never the dial-time roster — the userdata trap) */
const openPeers = () => [.../** @type {any} */ (get(peers))?.openedPeers ?? []].map(String);
const initiator = () => {
	if (!physicsRef) return null;
	if (get(physicsRef.simulating)) return me();
	const remote = get(physicsRef.remoteSimulating);
	return remote ? String(remote) : null;
};

/** 55: the AI agents among us and the peers we see — never the authority while a person is here */
const agentIds = () => peerFacts.agentsAmong(openPeers(), me());

/** 55 (1.48.1): who wrote the kit document last — the same answer on every peer holding it */
const incumbent = () => {
	try {
		return kit.doc()?.by || null;
	} catch {
		return null; // read while the kit itself is being built
	}
};

/** mcp-diorama2 (20): the roles map's reader when a roles plugin publishes one (every peer holds the same map), else null */
const roleOfPeer = () => {
	const info = /** @type {any} */ (get(rolesInfo));
	return typeof info?.roleOf === 'function' ? (/** @type {string} */ id) => info.roleOf(id) : null;
};

/** host-away-followups: the pages that are away (hidden or frozen: their last `linkaway` said so), this one too while
 * it is hidden — they stand aside as the authority (kit/authority.js) */
const awayIds = () => {
	const p = /** @type {any} */ (get(peers));
	const open = new Set(openPeers());
	const ids = [...(p?.awayPeers?.keys?.() ?? [])].map(String).filter((id) => open.has(id));
	const self = me();
	if (self && typeof document !== 'undefined' && document.visibilityState === 'hidden') ids.push(self);
	return ids;
};

/** the facts this peer decides the authority from (the debug hook reads them too) */
export function kitAuthorityFacts() {
	return { me: me(), peers: openPeers(), host: null, initiator: initiator(), incumbent: incumbent(), agents: agentIds(), roleOf: roleOfPeer(), away: awayIds() };
}

/** who decides, as this peer sees it */
export function kitAuthorityId() {
	return pickAuthority(kitAuthorityFacts());
}

/** @type {import('./core.js').KitHost} */
const host = {
	me,
	now: sessionNow,
	send(msg) {
		/** @type {any} */
		const peer = get(peers);
		if (peer) peer.send(msg);
	},
	isAuthority() {
		const id = me();
		return !id || kitAuthorityId() === id;
	},
	authorityId: () => kitAuthorityId(),
	// somebody of this session: this peer, an open link, or a row of the roster (a peer we hold no link to)
	knows: (id) => id === me() || openPeers().includes(id) || (/** @type {any[]} */ (get(userdata)) ?? []).some((r) => r?.[0] === id),
	// the roster's nickname (slot 1 of a userdata row), else the id — what api.peerNames reads
	nameOf: (id) => {
		const row = (/** @type {any[]} */ (get(userdata)) ?? []).find((r) => r?.[0] === id);
		return (row && typeof row[1] === 'string' && row[1]) || id;
	},
	// two games with no name of their own must not share one best score
	gameKey: () => get(gameIdentity)?.gameId || currentGameId(),
	storage: {
		get: (key, fallback = null) => readStored('tp:kit:' + key, fallback),
		set: (key, value) => writeStored('tp:kit:' + key, value) !== null
	},
	game: {
		get: () => get(gameState),
		set: (state, opts) => setGameState(state, opts),
		// a FRESH round even while playing: the one thing setGameState will not do (entering
		// playing from playing is a no-op), which is why Restart used to be reset -> Delay -> play
		restart: (opts = {}) =>
			commitGameState({
				state: 'playing',
				outcome: '',
				startedAt: sessionNow(),
				round: (get(gameState).round ?? 0) + 1,
				pausedAt: 0,
				pausedMs: 0,
				...(opts.vars ? { vars: opts.vars } : {})
			})
	},
	// 78 F17: a refusal is written down where people and agents look — the diagnostics log (the
	// agent's logs / status, the Debug console) — with its reason
	onRefused(r) {
		log('warn', 'kit', r.piece + '.' + r.op + ' refused: ' + r.reason, r.from ? { from: r.from } : undefined);
	},
	emit(piece, event, _payload, opts) {
		const type = kitNodeType(piece, event);
		// a LOCAL event keeps its pulse in this peer's trigger log (the perPlayer rule)
		const fireOpts = opts?.local ? { replicate: false } : undefined;
		if (flowRef) flowRef.fireModuleTrigger(type, undefined, fireOpts);
		else import('../flowRuntime').then((m) => m.fireModuleTrigger(type, undefined, fireOpts)).catch(() => {});
	}
};

/** THE kit of this app */
export const kit = createKit(host, KIT_PIECES);

/** 61-nav: is THIS peer the kit authority? (a module stepping a shared simulation) */
export function kitIsAuthority() {
	return host.isAuthority();
}

/** a `kit` / `kitreq` (or a piece's own) message from a peer (already through wireValidate)
 * @param {any} data @param {string | null} [from] the sending peer's id */
export function receiveKitMessage(data, from = null) {
	return kit.receive(data, from);
}

/** the handshake push (no events: arriving history fires nothing) */
export function kitPayload() {
	return kit.snapshot();
}

/** per frame (flowRuntime's tick) */
export function tickKit() {
	kit.tick();
	touchPickups();
	touchRace();
	stepChase();
	for (const fn of tickHooks) fn();
}

/** 93 LP1: per-frame hooks beside the kit's own (portals / checkpoints) — a hook, so the levels runtime
 * stays a dynamic import from here @type {Set<() => void>} */
const tickHooks = new Set();
/** @param {() => void} fn @returns {() => void} off */
export function onKitTick(fn) {
	tickHooks.add(fn);
	return () => tickHooks.delete(fn);
}

/** 34 R2: kit.pickups' TOUCH — this player walking into a registered pickup takes it. ~10x a
 * second, only while this peer plays (Interact or Play: an editor camera flying past a gem takes
 * nothing), and only this player's own position: every peer asks only for itself. */
let lastTouch = 0;
const _eye = new THREE.Vector3();
const _at = new THREE.Vector3();
/** mac-walk-sweep: the walk's moves since this check last looked (a long frame steps over a gem otherwise) */
const touchPath = walkReader();
function touchPickups() {
	const pickups = kit.impls.pickups?.extra;
	if (!pickups || !pickups.ids().length) return void touchPath();
	const now = sessionNow();
	if (now - lastTouch < 100) return;
	lastTouch = now;
	const path = touchPath();
	if (!gameFeelActive()) return;
	/** @type {any} */
	const camera = get(globalCamera);
	/** @type {any} */
	const group = get(objectsGroup);
	if (!camera?.getWorldPosition || !group) return;
	camera.getWorldPosition(_eye);
	pickups.touchCheck([_eye.x, _eye.y, _eye.z], (/** @type {string} */ id) => {
		const object = group.getObjectByProperty('uuid', id);
		return object ? object.getWorldPosition(_at).toArray() : null;
	}, undefined, path);
}

/** gaps G2: kit.race's TOUCH — this player reaching their NEXT gate passes it, and their Play press
 * starts their clock. Same cadence and the same "only while this peer plays" rule as the pickups. */
let lastRaceTouch = 0;
let racePlaying = false;
const raceTouchPath = walkReader();
function touchRace() {
	const race = kit.impls.race?.extra;
	if (!race || !race.ids().length) {
		racePlaying = false;
		return void raceTouchPath();
	}
	const now = sessionNow();
	if (now - lastRaceTouch < 100) return;
	lastRaceTouch = now;
	const path = raceTouchPath();
	const playing = gameFeelActive();
	if (playing && !racePlaying) race.enter();
	racePlaying = playing;
	if (!playing) return;
	/** @type {any} */
	const camera = get(globalCamera);
	/** @type {any} */
	const group = get(objectsGroup);
	if (!camera?.getWorldPosition || !group) return;
	camera.getWorldPosition(_eye);
	race.touchCheck([_eye.x, _eye.y, _eye.z], (/** @type {string} */ id) => {
		const object = group.getObjectByProperty('uuid', id);
		return object ? object.getWorldPosition(_at).toArray() : null;
	}, undefined, path);
}

/** kit.chase: the rules load only when a scene has a Chase wall. @type {any} */
let chasePlay = null;
/** the next time the rules may be asked for: a failed load (offline, an old page after a release) waits, not every tick */
let chaseAskAt = 0;
const CHASE_RETRY_MS = 5000;
/** moves what is carried by the front (flowRuntime) @type {(() => void) | null} */
let chaseMoved = null;
/** @param {() => void} fn */
export const onChaseMoved = (fn) => void (chaseMoved = fn);
let chaseStepping = false;
let chasePutBack = false;
function stepChase() {
	if (chasePlay) {
		chaseStepping = true;
		try {
			chasePlay.tickChase();
		} finally {
			chaseStepping = false;
		}
		if (!chasePutBack) return;
		chasePutBack = false;
		return chaseMoved?.();
	}
	const now = performance.now();
	if (now < chaseAskAt || !kit.impls.chase?.host.config()) return;
	chaseAskAt = now + CHASE_RETRY_MS;
	import('../chase/chasePlay.js').then((m) => (chasePlay = m)).catch(() => {});
}

/** this player was put back to a start or a gate: the wall steps now, so the next picture has it behind them */
export function chaseAfterPut() {
	if (!chasePlay || !kit.impls.chase?.host.config()) return;
	chasePutBack = true;
	if (!chaseStepping) stepChase();
}

/** play-viewer-plays: where a REGISTERED pickup is in THIS peer's world and how near a body must be;
 * null for an id that is not registered here or has no object @param {string} id
 * @returns {{pos: number[], radius: number} | null} */
export function kitPickupTouchFacts(id) {
	const facts = kit.impls.pickups?.touchFacts?.(id);
	/** @type {any} */
	const group = get(objectsGroup);
	if (!facts || !group) return null;
	const object = group.getObjectByProperty('uuid', id);
	return object ? { pos: object.getWorldPosition(new THREE.Vector3()).toArray(), radius: facts.radius } : null;
}

/** a scene clear / load: the next game starts from nothing.
 * 78 F16: `shared` = the room clears together (a replicated `/clear all`, a peer's
 * `clearscene`) with somebody here to share it — stamped fresh, so it beats a stale document.
 * Anything else (a travel, a boot restore, a scene loaded while alone) is LOCAL: the reset
 * starts from nothing but outranks nobody, so the room's live document (a late joiner's
 * handshake) is taken, and this peer's reset never wipes the room's game.
 * @param {{shared?: boolean}} [opts] */
export function resetKit(opts = {}) {
	kit.reset({ local: !(opts.shared && openPeers().length > 0) });
}

/** 34 R2: the grab question every grab path asks (kit.rules.checkGrab): reach + vetoes.
 * @param {any} req @returns {{ok: boolean, reason?: string, distance: number} | null} */
export function kitCheckGrab(req) {
	return kit.impls.rules?.extra?.checkGrab?.(req) ?? null;
}

/** 34 R2: the rules resolvePlaySettings lays OVER the scene's play block: `{reach, jump,
 * bounds}`, null = the kit sets none */
export function kitPlayRules() {
	return kit.impls.rules?.extra?.current?.() ?? { reach: null, jump: null, bounds: null };
}

/** roadmap 112: the kit's start slice `{rule, teams, team, start}` (spawnPick reads it over the scene's play.starts) */
export function kitStarts() {
	return kit.impls.starts?.extra?.current?.() ?? { rule: null, teams: null, team: {}, start: {} };
}

/** the entities runtime of THE kit (null until an entity piece is made) — the lifecycle contract */
export function kitEntitiesRuntime() {
	return entitiesOfKit(kit);
}

/** the debug hook / suites */
export function kitDebug() {
	return { doc: kit.doc(), stats: { ...kit.stats }, pending: kit.pending.size, authority: kitAuthorityId(), me: me(), refusals: kit.refusals.map((/** @type {any} */ r) => ({ ...r })) };
}
