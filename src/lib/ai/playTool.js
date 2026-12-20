// Roadmap 107b P1 (lane 107b-play) — PLAY AND TEST INPUT in the person's OWN tab (the connector's `play {action:
// "play" | "press"}`; the in-app assistant's play_mode / press_game). Rides showTool's lazy chunk (showTool.js
// re-exports it: no new build file). The pure half is playToolCore.js.
//
//   play_mode  {do: start | stop | status, here?}  start / stop Play FOR the person, here = Play here (start where
//              their editor camera is). Always FLAT: never VR, never AR (an immersive session needs their own
//              press). Their editor view and selection are put back on Stop (viewBack says so).
//   press_game {hud, value?} | {click}              press a HUD control or click an object AS A PLAYER, in their
//              Play, the way their own hand does it; the answer lists the nodes that fired.
//
// Two first-use kinds, each its own question (Always / This time / No, per app; This time = the one call that asked;
// Settings > Privacy lists them with Revoke): `play` (start and stop Play for you) and `press` (press game buttons for you). Neither is part of show's
// combined question, so an older "Allow everything" does not cover them. Refused in a headset and while the person
// types or drags. ONLY THIS TAB: entering Play changes only this tab (presence `playmode` as by hand), and nothing
// here can start, stop or steer Play or a recording on another peer. A press is a real game event for everyone in
// the session, exactly as the person's own press (the existing trigger / HUD value messages; nothing new is sent).

import { get } from 'svelte/store';
import { refProblem } from './objectRefScene.js';
import { isLocked, editorCam, orbitControls, objectsGroup, selectedObjects } from '../../stores/sceneStore';
import { showToastById } from '../../stores/appStore';
import { askPerson, askKnown } from './personAsk.js';
import { ownerOf } from '../agent/confirmCore.js';
import { sessionAnswers, alwaysAllowed, setAlways } from './showGrants.js';
import { busyReason, busyCamera, inVR } from './showTool.js';
import { createRateLimit } from './filesCore.js';
import { isHeadsetUA } from '../hdri/hdriCore.js';
import { PLAY_KIND, PRESS_KIND, PLAY_PER_MINUTE, PRESS_PER_MINUTE, SETTLE_MS, findElement, pressPlan, pressTarget, playDo, sameView, firedSince, gameFacts, hudFacts } from './playToolCore.js';

const playPace = createRateLimit(PLAY_PER_MINUTE);
const pressPace = createRateLimit(PRESS_PER_MINUTE);
/** the editor view when THIS tool started Play (put back on Stop), and who started it */
/** @type {{view: ReturnType<typeof editorView>, selection: string[], by: string, here: boolean} | null} */
let started = null;
/** whose call started that Play (its own identity: an app with no name of its own is its connection) */
let startedOwner = '';
// ...and only while that Play runs: once it has ended, by this tool or by the person's own Esc, nobody started the next one
isLocked.subscribe((v) => {
	if (v !== true) startedOwner = '';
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
const PLAY_DENIED = 'the person said no to letting you start and stop Play in this session: ask them to press Play (or Esc to stop)';
const PRESS_DENIED = 'the person said no to letting you press game buttons in this session: ask them to press it';

/**
 * Run `run` when this app may do `kind` here, else ask the person (their own buttons only).
 * @param {string} kind @param {string} tool @param {any} args @param {string} by
 * @param {{summary: string, prompt: string, owner?: string}} q `owner`: the asking call's own identity (its question's owner)
 * @param {() => Promise<any>} run
 * @param {string} denied the refusal after a No in this session
 */
async function gated(kind, tool, args, by, q, run, denied) {
	const key = answerKey(kind, by, q.owner);
	// "This time" is this one call: only Always (a named app, Settings > Privacy) runs again without a question. A call
	// that reads its own question's answer always goes through that question, so one answer runs once
	if (trustedApp(by) && alwaysAllowed(kind, by) && !askKnown(tool, args?.confirmId, q.owner)) return run();
	return askPerson(tool, args, {
		owner: q.owner,
		summary: q.summary,
		prompt: q.prompt,
		choices: [...(trustedApp(by) ? [{ label: 'Always', value: 'always' }] : []), { label: 'This time', value: 'once' }, { label: 'No', value: 'no', cancel: true }],
		// Always and No are kept when the person presses, not when the app reads the answer: an Always is in
		// Settings > Privacy from the press, and a No holds though nobody read it
		/** @param {string} value @param {{byLevel?: string}} [how] a level's own answer keeps nothing */
		onAnswer: (value, how) => {
			if (how?.byLevel) return;
			if (value === 'always' && trustedApp(by)) setAlways(kind, true, by);
			else if (value === 'no') sessionAnswers.set(key, 'no');
		},
		/** @param {string} value @param {{byLevel?: string}} [how] */
		apply: async (value, how) => {
			// read after the press: a No given since then, or an Always taken back since then, is the later word
			if (sessionAnswers.get(key) === 'no') return fail(denied, { refused: true, denied: true });
			if (value === 'always' && !how?.byLevel && !alwaysAllowed(kind, by)) return fail('the person took that permission back: nothing was done. Call again without confirmId to ask again.', { refused: true, revoked: true });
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
	if (!what) return fail('do: "start", "stop" or "status"');
	if (what === 'status') return playStatus();
	if (args.here !== undefined && typeof args.here !== 'boolean') return fail('here: true or false');
	// play-start-choice: where THIS run starts (FREE tier, per run); the person's own "Play starts from" is never written
	if (args.from !== undefined && !['start', 'here', 'look'].includes(args.from)) return fail('from: "start", "here" or "look"');
	if (what === 'start' && playing()) return { playing: true, changed: false, note: 'Already in Play.' };
	if (what === 'stop' && !playing()) return { playing: false, changed: false, note: 'Not in Play.' };
	// the read of a question this page asked goes on to its own answer (a No reads as that No; any other answer meets
	// the session's No again before anything runs); every other call is refused here
	const known = askKnown('play_mode', args.confirmId, ctx.owner);
	const no = sessionAnswers.get(answerKey(PLAY_KIND, by, ctx.owner)) === 'no';
	if (no && !known) return fail(PLAY_DENIED, { refused: true, denied: true });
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
		PLAY_DENIED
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
	// from: 'here' / 'look' = that start for this run; 'start' = the scene's start point (no start point: where they are);
	// here: true = Play here (the person's own last pick); neither = an ordinary press (their own preference applies)
	const started_ =
		from === 'here' || from === 'look'
			? ph.playFrom(from, { flat: true })
			: here
				? ph.playHere({ flat: true })
				: from === 'start'
					? ph.editorStartApplies() && !ph.hasStartPoint()
						? ph.playFrom('here', { flat: true })
						: (playMode.requestPlay({ flat: true, asIs: true }), true)
					: (playMode.requestPlay({ flat: true }), true);
	if (!started_) return fail('Play here could not start (the 3D view is not ready, or the person is in a headset)');
	for (let i = 0; i < 30 && !playing(); i++) await sleep(50);
	if (!playing()) return fail('Play did not start (the person may have pressed something at the same time): play {action: "play", do: "status"}');
	started = { view, selection, by, here };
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
	playMode.exitPlay();
	for (let i = 0; i < 30 && playing(); i++) await sleep(50);
	if (playing()) return fail('Play did not stop: ask the person to press Esc');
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
				if (live.length) (await import('../objectActions')).applySelectionSet(live);
			}
		}
	}
	started = null;
	debug.stops++;
	debug.last = { did: 'stop' };
	line('play-line', by + ' stopped Play.');
	return { playing: false, changed: true, startedBy: was ? was.by : 'person', ...(viewBack !== null ? { viewBack } : {}), say: 'Play stopped; you are back in the editor' + (viewBack ? ' with your view where it was.' : '.') };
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
	if (sessionAnswers.get(answerKey(PRESS_KIND, by, ctx.owner)) === 'no' && !known) return fail(PRESS_DENIED, { refused: true, denied: true });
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
	return gated(PRESS_KIND, 'press_game', args, by, { owner: ctx.owner, summary: words, prompt: 'Let ' + by.replace(/^An /, 'an ') + ' press game buttons for you? Now it would have ' + words + '. A press counts for everyone in the session.' }, () => doPress(act, words, by), PRESS_DENIED);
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
		game: { before: gameBefore, after: gameFacts(get(gameState)) },
		hud: hudFacts(/** @type {any} */ (get(hudRuntime))),
		say: words.charAt(0).toUpperCase() + words.slice(1) + ' as a player' + (fired.length ? '; ' + fired.length + ' node(s) fired.' : '; nothing fired.'),
		...(fired.length ? {} : { note: 'Nothing fired. inspect {action: "inspect", node} says why a node did not.' })
	};
}

/** unit / e2e */
export function playToolResetForTest() {
	started = null;
	playPace.reset();
	pressPace.reset();
	for (const k of [...sessionAnswers.keys()]) if (k.startsWith(PLAY_KIND + '\n') || k.startsWith(PRESS_KIND + '\n')) sessionAnswers.delete(k);
}

/** the suites' view */
export function playToolDebug() {
	return { ...debug, started: started ? { by: started.by, here: started.here, view: started.view } : null, editorView: editorView() };
}
