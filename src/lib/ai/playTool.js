// Roadmap 107b P1 (lane 107b-play) — PLAY AND TEST INPUT in the person's OWN tab (the connector's `play {action:
// "play" | "press"}`; the in-app assistant's play_mode / press_game). Rides showTool's lazy chunk (showTool.js
// re-exports it: no new build file). The pure half is playToolCore.js.
//
//   play_mode  {do: start | stop | status, here?}  start / stop Play FOR the person, here = Play here (start where
//              their editor camera is). Always FLAT: never VR, never AR (an immersive session needs their own
//              press). Their editor view and selection are put back on Stop (viewBack says so).
//   play_mode  {do: check, seconds?, go?}           gaps-play-check G3: a PLAY CHECK. Starts Play, optionally puts the
//              player at objects / points (inside the check only: there is no other way to move the person's player),
//              stays `seconds`, reports what fired, the game state, the HUD and the errors, then stops Play and puts
//              back what it can compare (each object's place, size, shown and own colour, the game state, HUD
//              values, their view and selection) and says what it could not. Its OWN first-use
//              kind `playcheck`: an Always for `play` never covers a check, an Always answered on the check's
//              question covers later checks only. Only while nobody else is connected (so nothing reaches another
//              device), never on top of a Play or a simulation that already runs.
//   press_game {hud, value?} | {click}              press a HUD control or click an object AS A PLAYER, in their
//              Play, the way their own hand does it; the answer lists the nodes that fired.
//
// Three first-use kinds (`playcheck` above is the third), each its own question (Always / This time / No, per app; This time = the one call that asked;
// Settings > Privacy lists them with Revoke): `play` (start and stop Play for you) and `press` (press game buttons for you). Neither is part of show's
// combined question, so an older "Allow everything" does not cover them. Refused in a headset and while the person
// types or drags. ONLY THIS TAB: entering Play changes only this tab (presence `playmode` as by hand), and nothing
// here can start, stop or steer Play or a recording on another peer. A press is a real game event for everyone in
// the session, exactly as the person's own press (the existing trigger / HUD value messages; nothing new is sent).

import { endPlayWords } from '../keyLabel.js';
import { get } from 'svelte/store';
import { refProblem } from './objectRefScene.js';
import { Box3 } from 'three';
import { isLocked, editorCam, orbitControls, objectsGroup, selectedObjects, globalCamera, playerCam, pokeScene } from '../../stores/sceneStore';
import { showToastById, peers } from '../../stores/appStore';
import { heldOf } from '../lockHeld';
import { roundCard } from '../hudDocs.js';
import { askPerson, askKnown } from './personAsk.js';
import { ownerOf } from '../agent/confirmCore.js';
import { sessionAnswers, alwaysAllowed, setAlways } from './showGrants.js';
import { busyReason, busyCamera, inVR } from './showTool.js';
import { createRateLimit } from './filesCore.js';
import { holdNodeTravel } from '../travelHold.js';
import { isHeadsetUA } from '../hdri/hdriCore.js';
import { screenShape } from '../screenShape.js';
import { PLAY_KIND, PRESS_KIND, CHECK_KIND, PLAY_PER_MINUTE, PRESS_PER_MINUTE, SETTLE_MS, findElement, pressPlan, pressTarget, playDo, sameView, firedSince, gameFacts, hudFacts, checkPlan, standAt, stateDiff, CHECK_PER_MINUTE } from './playToolCore.js';

const playPace = createRateLimit(PLAY_PER_MINUTE);
const pressPace = createRateLimit(PRESS_PER_MINUTE);
/** Play checks a minute, whoever asks: an app with Always cannot keep the screen in Play */
const checkPace = createRateLimit(CHECK_PER_MINUTE);
/** the editor view when THIS tool started Play (put back on Stop), and who started it */
/** @type {{view: ReturnType<typeof editorView>, selection: string[], held: string[], by: string, here: boolean} | null} */
let started = null;
/** whose call started that Play (its own identity: an app with no name of its own is its connection) */
let startedOwner = '';
// ...and only while that Play runs: once it has ended, by this tool or by the person's own Esc, nobody started the next one
/** while a Play this tool started runs (and through a check's put-back), Travel nodes are held on this device: the
 * person did not press Play, so the game never replaces their open scene @type {{asked: string[], release: () => void} | null} */
let travelHold = null;
/** an On Play stop that travels fires on the frames after Play ends: the hold outlives Play by this much */
const TRAVEL_GRACE_MS = 1500;
/** a Play asked for that has not started: how long its hold waits for it */
const TRAVEL_LATE_MS = 30_000;
/** @param {number} [after] ms */
function endTravelHold(after = 0) {
	const hold = travelHold;
	if (!hold) return;
	travelHold = null;
	if (after > 0) setTimeout(hold.release, after);
	else hold.release();
}
/** what a held Travel node asked for, for the answer @param {{asked: string[]} | null} hold */
const heldTravel = (hold) =>
	hold?.asked.length ? { travel: { held: hold.asked.slice(0, 20), note: 'A Travel node fired. A Play the AI starts never opens another scene: the open scene stayed. The person follows it in their own Play.' } } : {};
isLocked.subscribe((v) => {
	if (v !== true) startedOwner = '';
	if (v !== true && travelHold && !checking) endTravelHold(TRAVEL_GRACE_MS); // a check ends its own hold, after the put-back
});
const debug = { starts: 0, stops: 0, presses: 0, refused: 0, last: /** @type {any} */ (null) };

/** @param {string} msg @param {any} [extra] */
const fail = (msg, extra) => {
	debug.refused++;
	return { error: msg, ...(extra ?? {}) };
};
/** @param {number} ms */
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** a trusted app name (the Worker could not name it = no Always) @param {string} by */
const trustedApp = (by) => !/^(an )?ai app$/i.test(by.trim());
/** this page's answer for one kind, per app; an app with no name of its own shows the same name as every other such
 * app, so its answer is also keyed by its own connection (as show's answers are)
 * @param {string} kind @param {string} by @param {string} [owner] */
const answerKey = (kind, by, owner) => kind + '\n' + by + (trustedApp(by) ? '' : '\n' + ownerOf(owner));
const playing = () => get(isLocked) === true;

/** in a headset: an immersive session, or a headset's browser (Play there is the headset's own) */
function headset() {
	return inVR() || (typeof navigator !== 'undefined' && isHeadsetUA(navigator.userAgent));
}

/** the editor camera + orbit target, as numbers */
function editorView() {
	/** @type {any} */
	const cam = get(editorCam);
	if (!cam?.isObject3D) return null;
	/** @type {any} */
	const controls = get(orbitControls);
	return { position: cam.position.toArray(), quaternion: cam.quaternion.toArray(), target: controls?.target ? controls.target.toArray() : null };
}

/** @param {NonNullable<ReturnType<typeof editorView>>} v */
function putViewBack(v) {
	/** @type {any} */
	const cam = get(editorCam);
	if (!cam?.isObject3D) return;
	/** @type {any} */
	const controls = get(orbitControls);
	if (controls?.target && v.target) {
		controls.target.fromArray(v.target);
		controls.update?.();
	}
	cam.position.fromArray(v.position);
	cam.quaternion.fromArray(v.quaternion);
	cam.updateMatrixWorld(true);
}

const selectionNow = () => get(selectedObjects).map((/** @type {any} */ o) => o?.uuid ?? o).filter(Boolean);

/** the refusals after a No in this session */
const playDenied = () => 'the person said no to letting you start and stop Play in this session: ask them to press Play (or to stop: ' + endPlayWords() + ')';
const PRESS_DENIED = 'the person said no to letting you press game buttons in this session: ask them to press it';
const CHECK_DENIED = 'the person said no to a Play check in this session: ask them to press Play and try it themselves';

/**
 * Run `run` when this app may do `kind` here, else ask the person (their own buttons only).
 * Always and No are kept when the person presses, not when the app reads the answer: an Always is in Settings > Privacy
 * from the press (a Revoke before the read stays a revoke), and a No holds though nobody read it. `apply` only runs.
 * @param {string} kind @param {string} tool @param {any} args @param {string} by
 * @param {{summary: string, prompt: string, owner?: string}} q `owner`: the asking call's own identity (its question's owner)
 * @param {() => Promise<any>} run
 * @param {() => string | null} denied the refusal when a No of this session stands at the read (null: none)
 */
async function gated(kind, tool, args, by, q, run, denied) {
	// "This time" is this one call: only Always (a named app, Settings > Privacy) runs again without a question. A call
	// that reads its own question's answer always goes through that question, so one answer runs once
	if (trustedApp(by) && alwaysAllowed(kind, by) && !askKnown(tool, args?.confirmId, q.owner)) return run();
	const key = answerKey(kind, by, q.owner);
	return askPerson(tool, args, {
		owner: q.owner,
		summary: q.summary,
		prompt: q.prompt,
		choices: [...(trustedApp(by) ? [{ label: 'Always', value: 'always' }] : []), { label: 'This time', value: 'once' }, { label: 'No', value: 'no', cancel: true }],
		/** @param {string} value @param {{byLevel?: string}} [how] a level's own answer keeps nothing */
		onAnswer: (value, how) => {
			if (how?.byLevel) return;
			if (value === 'always' && trustedApp(by)) setAlways(kind, true, by);
			else if (value === 'no') sessionAnswers.set(key, 'no');
		},
		apply: async () => {
			// read after the press: a No given since then is the later word
			const no = denied();
			if (no) return fail(no, { refused: true, denied: true });
			return run();
		}
	});
}

/** the line the person sees @param {string} id @param {string} text @param {any[]} [actions] */
function line(id, text, actions = []) {
	try {
		showToastById(id, text, actions);
	} catch {}
}

/** what Play is doing in this tab */
async function playStatus() {
	const { playingHere } = await import('../playHere.js');
	return {
		playing: playing(),
		screen: screenShape(), // 2.11: the person's own screen shape, never its size
		// 107b-int-2 (claude:9 ruling Q7): a Play the person started by hand says so; stop it only when they ask
		...(playing() ? { here: get(playingHere), startedBy: started ? started.by : 'person' } : {}),
		note: playing()
			? started
				? 'Stop: play {action: "play", do: "stop"}.'
				: 'The person started this Play themselves: stop it only when they ask (play {action: "play", do: "stop"}).'
			: 'Start: play {action: "play", do: "start"} (here: true = where their view is; from: "start" | "here" | "look" for this run only).'
	};
}

// ---------------------------------------------------------------- play_mode

/** @param {any} args @param {{by?: string, owner?: string}} [ctx] `owner`: the call's own identity (questions it may read) */
export async function playModeTool(args = {}, ctx = {}) {
	const by = String(ctx.by || 'The assistant');
	const what = playDo(args);
	if (!what) return fail('do: "start", "stop", "status" or "check"');
	if (what === 'status') return playStatus();
	if (args.here !== undefined && typeof args.here !== 'boolean') return fail('here: true or false');
	// play-start-choice: where THIS run starts (FREE tier, per run); the person's own "Play starts from" is never written
	if (args.from !== undefined && !['start', 'here', 'look'].includes(args.from)) return fail('from: "start", "here" or "look"');
	const plan = what === 'check' ? checkPlan(args) : null;
	if (plan && 'error' in plan) return fail(plan.error);
	if (what === 'check') {
		const no = checkRefusal();
		if (no) return fail(no, { refused: true });
	}
	if (what === 'start' && playing()) return { playing: true, changed: false, note: 'Already in Play.' };
	if (what === 'stop' && !playing()) return { playing: false, changed: false, note: 'Not in Play.' };
	// a check has its own answers; a No to starting Play in this session also stops a check (a check starts Play),
	// while a No to a check leaves the start / stop question as it was
	// the read of a question this page asked goes on to its own answer (a No reads as that No; any other answer meets
	// the session's No again before anything runs); every other call is refused here
	const known = askKnown('play_mode', args.confirmId, ctx.owner);
	const playNo = () => (sessionAnswers.get(answerKey(PLAY_KIND, by, ctx.owner)) === 'no' ? playDenied() : null);
	const checkNo = () => (sessionAnswers.get(answerKey(CHECK_KIND, by, ctx.owner)) === 'no' ? CHECK_DENIED : playNo());
	const no = what === 'check' ? checkNo() : playNo();
	if (no && !known) return fail(no, { refused: true, denied: true });
	if (headset()) return fail('the person is in a VR headset: Play there is theirs to start and stop. Ask them.', { refused: true, vr: true });
	const busy = busyReason() || (await busyCamera());
	if (busy) return fail(busy + ': try again in a moment', { refused: true, busy: true });
	if (!known) {
		const wait = playPace.check();
		if (wait) return fail('too many Play starts and stops: wait ' + wait + ' s', { refused: true, retryAfter: wait });
	}
	// "This time" is one call, so the stop of a Play that this same app started is not asked again: it only ends what
	// the person's yes began, and gives their view back
	if (what === 'stop' && !no && started && started.by === by && startedOwner === ownerOf(ctx.owner)) return stopPlay(by);
	if (plan && !('error' in plan)) {
		const places = await resolvePlaces(plan.go);
		if ('error' in places) return fail(places.error);
		const waitCheck = known ? 0 : checkPace.check();
		if (waitCheck) return fail('too many Play checks: wait ' + waitCheck + ' s', { refused: true, retryAfter: waitCheck });
		const summary = 'run a Play check (start Play for about ' + plan.seconds + ' s' + (places.list.length ? ', put the player at ' + places.list.length + (places.list.length === 1 ? ' place' : ' places') : '') + ', then stop and put things back)';
		// its own kind: only an Always answered on THIS question runs a later check without asking; `play`'s never does
		return gated(
			CHECK_KIND,
			'play_mode',
			args,
			by,
			{ owner: ctx.owner, summary, prompt: 'Let ' + by.replace(/^An /, 'an ') + ' test Play for you? Now it would ' + summary + '. Only on this screen, never in VR.' },
			() => runCheck(plan, places.list, by, ctx.owner),
			checkNo
		);
	}
	/** @type {'start' | 'here' | 'look' | null} */
	const from = args.from ?? null;
	const here = args.here === true || from === 'here' || from === 'look';
	const summary = what === 'start' ? (from === 'look' ? 'start Play where your view looks' : here ? 'start Play here (where your view is)' : from === 'start' ? "start Play at the scene's start point" : 'start Play') : 'stop Play';
	return gated(
		PLAY_KIND,
		'play_mode',
		args,
		by,
		{ owner: ctx.owner, summary, prompt: 'Let ' + by.replace(/^An /, 'an ') + ' start and stop Play for you? Now it would ' + summary + '. Only on this screen, never in VR.' },
		() =>
			what === 'start'
				? startPlay(here, by, from).then((r) => {
						startedOwner = ownerOf(ctx.owner);
						return r;
					})
				: stopPlay(by),
		playNo
	);
}

/** @param {boolean} here @param {string} by @param {'start' | 'here' | 'look' | null} [from] */
async function startPlay(here, by, from = null) {
	if (playing()) return { playing: true, changed: false, note: 'Already in Play.' };
	if (headset()) return fail('the person put on a headset: not started', { refused: true, vr: true });
	playPace.note();
	const [playMode, ph] = await Promise.all([import('../playMode'), import('../playHere.js')]);
	const view = editorView();
	const selection = selectionNow();
	const held = heldOf(selection);
	// from: 'here' / 'look' = that start for this run; 'start' = the scene's start point (no start point: where they are);
	// here: true = Play here (the person's own last pick); neither = an ordinary press (their own preference applies)
	// from before the press: a Travel node that fires on Play start meets the hold
	travelHold ??= holdNodeTravel((scene) => line('play-travel', 'The game asked to travel to "' + scene + '". ' + by + ' started this Play, so your scene stayed open. Press Play yourself to follow it.'));
	/** @type {any} */
	let started_ = false;
	try {
		started_ =
			from === 'here' || from === 'look'
				? ph.playFrom(from, { flat: true })
				: here
					? ph.playHere({ flat: true })
					: from === 'start'
						? ph.editorStartApplies() && !ph.hasStartPoint()
							? ph.playFrom('here', { flat: true })
							: (playMode.requestPlay({ flat: true, asIs: true }), true)
						: (playMode.requestPlay({ flat: true }), true);
	} catch (e) {
		endTravelHold(); // a start that threw holds nothing: the person's next own Play travels
		throw e;
	}
	if (!started_) endTravelHold();
	if (!started_) return fail('Play here could not start (the 3D view is not ready, or the person is in a headset)');
	for (let i = 0; i < 30 && !playing(); i++) await sleep(50);
	// a Play that enters late (a slow device) still meets the hold: it ends with that Play (the subscriber above), or
	// after TRAVEL_LATE_MS when no Play came
	if (!playing()) {
		const waiting = travelHold; // only this start's hold: a later start or check has its own
		setTimeout(() => !playing() && travelHold === waiting && endTravelHold(), TRAVEL_LATE_MS);
	}
	if (!playing()) return fail('Play did not start (the person may have pressed something at the same time): play {action: "play", do: "status"}');
	started = { view, selection, held, by, here };
	debug.starts++;
	debug.last = { did: 'start', here, from };
	line('play-line', by + ' started Play' + (here ? ' here' : '') + '. Esc stops it.', [{ label: 'Stop', action: () => playMode.exitPlay() }]);
	return {
		playing: true,
		changed: true,
		here,
		// where this run started: start (the scene's start point), here, look (a start point picked on this device = start)
		from: ph.playHereDebug().round ? (ph.playHereDebug().last?.from ?? 'here') : 'start',
		say: 'Play started' + (here ? ' where your view was' : '') + ' on your screen only.',
		note: 'Nobody else entered Play. A press counts for everyone in the session: play {action: "press", hud | click}. Stop puts your editor view back.'
	};
}

/** @param {string} by */
async function stopPlay(by) {
	if (!playing()) return { playing: false, changed: false, note: 'Not in Play.' };
	playPace.note();
	const playMode = await import('../playMode');
	const was = started;
	const hold = travelHold;
	playMode.exitPlay();
	for (let i = 0; i < 30 && playing(); i++) await sleep(50);
	if (playing()) return fail('Play did not stop: ask the person to ' + endPlayWords());
	// the transient exit settles on the next macrotask; Play here puts its own view back on it
	await sleep(60);
	let viewBack = null;
	if (was?.view) {
		if (!sameView(editorView(), was.view)) putViewBack(was.view);
		viewBack = sameView(editorView(), was.view);
		if (was.selection.length) {
			const now = selectionNow();
			if (now.length !== was.selection.length || !was.selection.every((u) => now.includes(u))) {
				const group = /** @type {any} */ (get(objectsGroup));
				const live = was.selection.filter((u) => !!group?.getObjectByProperty?.('uuid', u));
				if (live.length) (await import('../objectActions')).applySelectionSet(live, false, was.held);
			}
		}
	}
	started = null;
	debug.stops++;
	debug.last = { did: 'stop' };
	line('play-line', by + ' stopped Play.');
	return { playing: false, changed: true, startedBy: was ? was.by : 'person', ...(viewBack !== null ? { viewBack } : {}), ...heldTravel(hold), say: 'Play stopped; you are back in the editor' + (viewBack ? ' with your view where it was.' : '.') };
}

// ---------------------------------------------------------------- the Play check (gaps-play-check G3)

/** how long Play's own entry takes before the player may be put somewhere, ms */
const CHECK_ENTRY_MS = 400;
/** one check at a time */
let checking = false;

/** is anybody else connected (the open links, as gamePresence's livePeers counts them) */
function someoneElse() {
	/** @type {any} */
	const peer = get(peers);
	return !!peer?.openedPeers && [...peer.openedPeers].length > 0;
}

/** why a check cannot run now (asked before the question and again when it is answered), or '' */
function checkRefusal(mine = false) {
	if (checking && !mine) return 'a Play check is already running: wait for its answer';
	if (playing()) return 'Play is already running: a check starts and stops its own Play. Stop Play first (the person\'s own Play is theirs to stop), or test in it with play {action: "press"}.';
	if (someoneElse()) return 'a Play check runs only while nobody else is connected (what happens in Play counts for everyone in a session, and a check must leave nothing behind). An agent page can use playtest in its own Play; or ask the person to press Play.';
	return '';
}

/**
 * Where each `go` entry puts the player's feet.
 * @param {(string | number[])[]} go
 * @returns {Promise<{list: {label: string, feet: number[]}[]} | {error: string}>}
 */
async function resolvePlaces(go) {
	/** @type {{label: string, feet: number[]}[]} */
	const list = [];
	for (const g of go) {
		if (typeof g === 'string') {
			const o = objectOf(g);
			if (!o) return { error: refProblem(g) };
			if (o.ambiguous) return { error: o.ambiguous + ' objects are named "' + g + '": give the uuid' };
			o.updateWorldMatrix?.(true, true);
			const box = new Box3().setFromObject(o);
			if (box.isEmpty()) {
				const p = o.getWorldPosition(box.min.clone());
				list.push({ label: o.name || g, feet: [p.x, p.y, p.z] });
			} else list.push({ label: o.name || g, feet: standAt({ min: box.min.toArray(), max: box.max.toArray() }) });
		} else if (g.length === 3) list.push({ label: 'point', feet: g.slice() });
		else {
			const { surfaceBelow } = await import('../playHere.js');
			list.push({ label: 'point', feet: [g[0], surfaceBelow([g[0], 1000, g[1]]) ?? 0, g[1]] });
		}
	}
	return { list };
}

/** what a check can put back, per object under the scene: place, size, shown, own colour @returns {Map<string, import('./playToolCore.js').ObjectState>} */
function objectStates() {
	const group = /** @type {any} */ (get(objectsGroup));
	const out = new Map();
	group?.traverse?.((/** @type {any} */ o) => {
		if (o === group || !o.uuid) return;
		const m = o.material && !Array.isArray(o.material) ? o.material : null;
		out.set(o.uuid, {
			p: o.position.toArray(),
			q: o.quaternion.toArray(),
			s: o.scale.toArray(),
			v: o.visible !== false,
			parent: o.parent?.uuid ?? '',
			...(m?.color?.getHex ? { c: m.color.getHex() } : {}),
			...(typeof m?.opacity === 'number' ? { o: m.opacity } : {})
		});
	});
	return out;
}

/** put the changed objects back as `before` has them @param {Map<string, import('./playToolCore.js').ObjectState>} before @param {string[]} ids */
function putStatesBack(before, ids) {
	const group = /** @type {any} */ (get(objectsGroup));
	let n = 0;
	for (const id of ids) {
		const o = group?.getObjectByProperty?.('uuid', id);
		const b = before.get(id);
		if (!o || !b) continue;
		o.position.fromArray(b.p);
		o.quaternion.fromArray(b.q);
		o.scale.fromArray(b.s);
		o.visible = b.v;
		const m = o.material && !Array.isArray(o.material) ? o.material : null;
		if (m && b.c !== undefined && m.color?.setHex) m.color.setHex(b.c);
		if (m && b.o !== undefined) m.opacity = b.o;
		o.updateMatrixWorld?.(true);
		n++;
	}
	return n;
}

/** the player's feet to a point, only while this tab is in Play @param {number[]} feet @param {any} cc charController */
function placePlayer(feet, cc) {
	if (!playing()) return false;
	/** @type {any} */
	const cam = get(playerCam) || get(globalCamera);
	if (!cam?.isObject3D) return false;
	const h = Number(/** @type {any} */ (get(cc.charControl))?.eyeHeight);
	const eye = Number.isFinite(h) && h > 0 ? h : cc.PLAYER_EYE_HEIGHT;
	cam.position.set(feet[0], feet[1] + eye, feet[2]);
	if (cam.parent?.isObject3D && cam.parent.worldToLocal) {
		cam.parent.updateWorldMatrix(true, false);
		cam.parent.worldToLocal(cam.position);
	}
	cam.updateMatrixWorld(true);
	cc.resetWalker(); // no fall speed or floor memory carried over from the last place
	return true;
}

/**
 * @param {{seconds: number, stay: number}} plan @param {{label: string, feet: number[]}[]} places
 * @param {string} by @param {string} [owner]
 */
async function runCheck(plan, places, by, owner) {
	// the person may have started Play, or someone may have joined, while the question was open
	const no = checkRefusal();
	if (no) return fail(no, { refused: true });
	if (headset()) return fail('the person put on a headset: not started', { refused: true, vr: true });
	const wait = checkPace.check();
	if (wait) return fail('too many Play checks: wait ' + wait + ' s', { refused: true, retryAfter: wait });
	checking = true; // before the first await: a second app's check cannot start beside this one
	let begun = false; // a check whose Play did not start leaves the hold to that start (it waits for a late Play)
	try {
		const busy = busyReason() || (await busyCamera());
		if (busy) return fail(busy + ': try again in a moment', { refused: true, busy: true });
		const [physics, gs, hud, flowStore, diag, cc] = await Promise.all([import('../physics'), import('../gameState.js'), import('../hudDocs.js'), import('../../stores/flowStore.js'), import('../diagnostics.js'), import('../charController')]);
		if (get(physics.simulating)) return fail('the simulation is running: a check could not put the objects back. Stop the simulation first.', { refused: true });
		const again = checkRefusal(true);
		if (again) return fail(again, { refused: true });
		checkPace.note();
		const statesBefore = objectStates();
		const gameBefore = structuredClone(get(gs.gameState));
		const hudBefore = structuredClone(get(hud.hudRuntime));
		const hudValuesBefore = structuredClone(get(hud.hudValues));
		const startedAt = Date.now(); // the diagnostics' clock
		const t0Ms = performance.now(); // the length: a clock set during the run does not count
		const t0 = structuredClone(get(flowStore.flowTriggers));
		const began = await startPlay(false, by, null);
		if (!began.changed) return began;
		begun = true;
		startedOwner = ownerOf(owner);
		const hold = travelHold; // held through the put-back below (the finally ends it)
		const nodeOf = () => {
			const byId = new Map(flowStore.allNodes().map((/** @type {any} */ n) => [n.id, n]));
			return (/** @type {string} */ id) => byId.get(id);
		};
		const nameOf = (/** @type {string} */ u) => String(/** @type {any} */ (get(objectsGroup))?.getObjectByProperty?.('uuid', u)?.name ?? '');
		const r2 = (/** @type {number} */ n) => Math.round(n * 100) / 100;
		/** @type {any[]} */
		const stops = [];
		/** @type {any[]} */
		let fired = [];
		/** @type {any} */
		let gameAfter = null;
		/** @type {any} */
		let hudAfter = null;
		/** @type {any[]} */
		let errors = [];
		let endedEarly = false;
		/** @type {unknown} */
		let threw = null;
		try {
			// Play's own entry (the spawn, the walker's hold) lands on the next frames: a place set before it would be overwritten
			await sleep(CHECK_ENTRY_MS);
			for (const place of places.length ? places : [null]) {
				if (!playing() || someoneElse()) break;
				const before = structuredClone(get(flowStore.flowTriggers));
				if (place) placePlayer(place.feet, cc);
				for (let left = plan.stay * 1000; left > 0 && playing() && !someoneElse(); left -= 100) await sleep(Math.min(100, left));
				const here = firedSince(before, get(flowStore.flowTriggers), nodeOf(), nameOf);
				if (place) {
					// where the walk left them (gravity, a floor, a wall): the feet at the end of the stay
					const body = playing() ? cc.localPlayerBody() : null;
					stops.push({ at: place.label, feet: place.feet.map(r2), ...(body ? { stood: [r2(body.eye.x), r2(body.feetY), r2(body.eye.z)] } : {}), fired: here.slice(0, 20) });
				}
			}
			fired = firedSince(t0, get(flowStore.flowTriggers), nodeOf(), nameOf);
			gameAfter = gameFacts(get(gs.gameState), get(roundCard)?.facts);
			hudAfter = hudFacts(/** @type {any} */ (get(hud.hudRuntime)));
			errors = diag
				.entries()
				.filter((/** @type {any} */ e) => (e.last ?? e.t) >= startedAt && (e.level === 'error' || e.level === 'warn'))
				.slice(-10)
				.map((/** @type {any} */ e) => ({ level: e.level, text: diag.redactSecrets(String(e.message ?? '')).slice(0, 200) }));
		} catch (e) {
			threw = e;
		}
		// ---- out of Play and the put-back, whatever happened above; each step on its own
		const joined = someoneElse();
		if (!playing()) endedEarly = true;
		let viewBack = null;
		try {
			if (playing()) {
				if (joined) endedEarly = true;
				viewBack = (await stopPlay(by)).viewBack ?? null;
			} else {
				// the person left Play themselves: their view is where they put it
				started = null;
				await sleep(60);
			}
		} catch (e) {
			threw ??= e;
		}
		let putBack = 0;
		let sceneBack = false;
		let left = { changed: /** @type {string[]} */ ([]), added: /** @type {string[]} */ ([]), gone: /** @type {string[]} */ ([]) };
		// someone joined during the run: what happened in Play now counts for them too, as in any Play. Nothing is
		// written back around the wire; the answer says so.
		if (!joined && !playing()) {
			try {
				if (get(physics.simulating)) physics.resetSimulation(); // the run's physics: the initial layout back, spawned objects gone
				await sleep(50);
			} catch (e) {
				threw ??= e;
			}
			try {
				if (!someoneElse()) {
					// nobody else is connected, so these are this tab's own copies: set back, nothing to send
					gs.gameState.set(gameBefore);
					hud.hudRuntime.set(hudBefore);
					hud.hudValues.set(hudValuesBefore);
					putBack = putStatesBack(statesBefore, stateDiff(statesBefore, objectStates()).changed);
					if (putBack) pokeScene();
				}
			} catch (e) {
				threw ??= e;
			}
		}
		try {
			left = stateDiff(statesBefore, objectStates());
			sceneBack = !joined && !left.changed.length && !left.added.length && !left.gone.length;
		} catch (e) {
			threw ??= e;
		}
		debug.last = { did: 'check', places: places.length, fired: fired.length, sceneBack, putBack, joined };
		line('play-line', by + ' ran a Play check' + (sceneBack ? '; objects, game state and HUD are back as they were.' : '; some things could not be put back.'));
		if (threw) return fail('the Play check failed part way (' + diag.redactSecrets(String(/** @type {any} */ (threw)?.message ?? threw)).slice(0, 120) + '); Play was stopped' + (sceneBack ? ' and the objects, game state and HUD were put back' : '') + '.', { playing: playing(), restored: { scene: sceneBack, putBack } });
		return {
			checked: true,
			playing: playing(),
			seconds: Math.round((performance.now() - t0Ms) / 100) / 10,
			...(endedEarly ? { endedEarly: joined ? 'someone joined the session' : 'the person ended Play' } : {}),
			...(stops.length ? { stops } : {}),
			screen: screenShape(),
			fired: fired.slice(0, 60),
			...(fired.length > 60 ? { moreFired: fired.length - 60 } : {}),
			game: { before: gameFacts(gameBefore), after: gameAfter },
			hud: hudAfter,
			...(errors.length ? { errors } : {}),
			...heldTravel(hold),
			restored: {
				scene: sceneBack,
				putBack,
				...(viewBack !== null ? { viewBack } : {}),
				...(joined ? { joined: true } : {}),
				...(sceneBack || joined ? {} : { notBack: { changed: left.changed.length, added: left.added.length, removed: left.gone.length } })
			},
			say: 'Play check done' + (endedEarly ? ' (ended early: ' + (joined ? 'someone joined the session' : 'the person ended Play') + ')' : '') + ': ' + (fired.length ? fired.length + ' node(s) fired' : 'nothing fired') + (errors.length ? ', ' + errors.length + ' error line(s)' : ', no errors') + '. ' + (sceneBack ? 'Objects, game state and HUD are back as they were.' : joined ? 'Someone joined during the run, so nothing was put back: what happened in Play counts for them too.' : 'Some things could not be put back.'),
			note:
				'game.after and hud are as Play ended. restored.scene covers what a check can compare and put back: each object\'s place, size, shown / hidden and own colour, the game state and the HUD values.' +
				(sceneBack || joined ? '' : ' restored.notBack counts objects the run changed in ways a check cannot undo (made or removed by logic): tell the person.') +
				(fired.length ? '' : ' Nothing fired: inspect {action: "inspect", node} says why a node did not.')
		};
	} finally {
		checking = false;
		if (begun && !playing()) endTravelHold(TRAVEL_GRACE_MS);
	}
}

// ---------------------------------------------------------------- press_game

/** @param {string} ref an object uuid or exact name */
function objectOf(ref) {
	const group = /** @type {any} */ (get(objectsGroup));
	if (!group) return null;
	const byId = group.getObjectByProperty?.('uuid', ref);
	if (byId && byId !== group) return byId;
	/** @type {any[]} */
	const named = [];
	group.traverse?.((/** @type {any} */ o) => {
		if (o !== group && o.name === ref) named.push(o);
	});
	return named.length === 1 ? named[0] : named.length > 1 ? { ambiguous: named.length } : null;
}

/** @param {any} args @param {{by?: string, owner?: string}} [ctx] `owner`: the call's own identity (questions it may read) */
export async function pressGameTool(args = {}, ctx = {}) {
	const by = String(ctx.by || 'The assistant');
	const target = pressTarget(args);
	if ('error' in target) return fail(target.error);
	if (!playing()) return fail('the person is not in Play: a player presses only in Play (in the editor the game\'s screens are inert). Start it with play {action: "play", do: "start"}, or ask them to press Play.', { refused: true, notPlaying: true });
	const known = askKnown('press_game', args.confirmId, ctx.owner);
	const pressNo = () => (sessionAnswers.get(answerKey(PRESS_KIND, by, ctx.owner)) === 'no' ? PRESS_DENIED : null);
	if (pressNo() && !known) return fail(PRESS_DENIED, { refused: true, denied: true });
	if (headset()) return fail('the person is in a VR headset: presses there are theirs', { refused: true, vr: true });
	const busy = busyReason();
	if (busy) return fail(busy + ': try again in a moment', { refused: true, busy: true });
	const [hud, flow] = await Promise.all([import('../hudDocs.js'), import('../flowRuntime')]);
	/** @type {() => any} */
	let act;
	/** @type {string} */
	let words;
	if ('hud' in target) {
		const found = findElement(get(hud.hudDocs), target.hud);
		if (!found) return fail('no HUD element "' + target.hud + '": hud {action: "list"} lists the ids');
		const { cameraPreview } = await import('../cameraPreview');
		const cam = /** @type {any} */ (get(cameraPreview))?.uuid ?? null;
		const runtime = /** @type {any} */ (get(hud.hudRuntime))?.[found.el.id];
		const shown = hud.activeHudKeys(cam).includes(found.key) && hud.visibleScreen(found.key)?.id === found.screen?.id && runtime?.hidden !== true;
		if (!shown) return fail('"' + (found.el.label || found.el.id) + '" is not on the screen the player sees now (screen "' + (found.screen?.name || found.screen?.id) + '"): a player cannot press it. inspect shows the game state.', { refused: true, notShown: true });
		const plan = pressPlan(found.el, { value: target.value, current: hud.hudValueOf(found.el.id, runtime?.value ?? found.el.value), runtime });
		if ('error' in plan) return fail(plan.error);
		const el = found.el;
		words = plan.words;
		act = () => {
			if (plan.write) hud.setHudValue(el.id, plan.write.value, { shared: !!el.shared });
			const reached = plan.pulse ? flow.fireHudButton(el.id) : 0;
			return { element: el.id, kind: plan.kind, ...(plan.write ? { value: plan.write.value, shared: !!el.shared } : {}), ...(plan.pulse ? { reached } : {}) };
		};
	} else {
		const o = objectOf(target.click);
		if (!o) return fail(refProblem(target.click));
		if (o.ambiguous) return fail(o.ambiguous + ' objects are named "' + target.click + '": give the uuid');
		words = 'clicked ' + (o.name || 'an object');
		act = () => {
			const reached = flow.fireObjectClick(o.uuid);
			return { object: o.name || o.uuid, uuid: o.uuid, reached, ...(reached ? {} : { note: 'nothing listens for a click on it (no On Click reaches it)' }) };
		};
	}
	if (!known) {
		const wait = pressPace.check();
		if (wait) return fail('too many presses: wait ' + wait + ' s', { refused: true, retryAfter: wait });
	}
	return gated(PRESS_KIND, 'press_game', args, by, { owner: ctx.owner, summary: words, prompt: 'Let ' + by.replace(/^An /, 'an ') + ' press game buttons for you? Now it would have ' + words + '. A press counts for everyone in the session.' }, () => doPress(act, words, by), pressNo);
}

/** @param {() => any} act @param {string} words @param {string} by */
async function doPress(act, words, by) {
	if (!playing()) return fail('Play ended before the press: nothing was pressed', { refused: true, notPlaying: true });
	pressPace.note();
	// the stores themselves, never runtimeTools / runtimeCore: importing those would split them out of the agent
	// tools' chunk (+2 build files, past the export ceiling)
	const [{ flowTriggers, allNodes }, { gameState }, { hudRuntime }] = await Promise.all([import('../../stores/flowStore.js'), import('../gameState.js'), import('../hudDocs.js')]);
	const before = structuredClone(get(flowTriggers));
	const gameBefore = gameFacts(get(gameState));
	const did = act();
	await sleep(SETTLE_MS);
	const byId = new Map(allNodes().map((n) => [n.id, n]));
	const nameOf = (/** @type {string} */ u) => String(/** @type {any} */ (get(objectsGroup))?.getObjectByProperty?.('uuid', u)?.name ?? '');
	const fired = firedSince(before, get(flowTriggers), (id) => byId.get(id), nameOf);
	debug.presses++;
	debug.last = { did: 'press', words, fired: fired.length };
	line('press-line', by + ' ' + words + '.');
	return {
		did,
		fired: fired.slice(0, 60),
		...(fired.length > 60 ? { moreFired: fired.length - 60 } : {}),
		game: { before: gameBefore, after: gameFacts(get(gameState), get(roundCard)?.facts) },
		hud: hudFacts(/** @type {any} */ (get(hudRuntime))),
		say: words.charAt(0).toUpperCase() + words.slice(1) + ' as a player' + (fired.length ? '; ' + fired.length + ' node(s) fired.' : '; nothing fired.'),
		...(fired.length ? {} : { note: 'Nothing fired. inspect {action: "inspect", node} says why a node did not.' })
	};
}

/** unit / e2e */
export function playToolResetForTest() {
	started = null;
	endTravelHold();
	checking = false;
	checkPace.reset();
	playPace.reset();
	pressPace.reset();
	for (const k of [...sessionAnswers.keys()]) if (k.startsWith(PLAY_KIND + '\n') || k.startsWith(PRESS_KIND + '\n') || k.startsWith(CHECK_KIND + '\n')) sessionAnswers.delete(k);
}

/** the suites' view */
export function playToolDebug() {
	return { ...debug, started: started ? { by: started.by, here: started.here, view: started.view } : null, editorView: editorView() };
}
