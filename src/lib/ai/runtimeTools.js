// Roadmap 85 R1-R4 + R8 (85b, lane 85-runtime) — SEE WHAT THE GAME DOES. The connector groups them as
// `inspect {inspect, validate, logs, playtest}`; local agents keep the fine names.
//
//   inspect_runtime  the sanctioned, read-only, agent-scoped version of the debugStores hook: FIXED read
//                    projections (the trigger log, the game shell, the kit's document + authority, behaviour
//                    and script errors, who simulates) and "why didn't X fire" for one node or object. No store
//                    handle leaves this file and nothing here writes.
//   validate_scene   the playability lint (runtimeCore.validateScene): what will not work when someone presses Play
//   logs             the page's diagnostics ring + toast history since a moment (status() carries the newest few)
//   playtest         a virtual player in the AGENT PAGE's own Play (B4b: never on a person's page): walk, look,
//                    click, grab, press a key or a HUD button, wait — then what fired, the HUD and the errors
//
// Schemas live in the registry getAiTools builds, so the in-app assistant, the agent page, the bridge and the
// connector catalog list one definition. Everything heavy loads on first use (flowRuntime, physics, the kit
// and playMode are history-family; this module sits in the assistant's static graph and the catalog's SSR load).
import { isManySelector, resolveSelector } from '../selectorCore.js'; // 102b-flows
import { get } from 'svelte/store';
import * as THREE from 'three';
import { refProblem, sceneRef } from './objectRefScene.js';
import { objectsGroup, isLocked, globalCamera } from '../../stores/sceneStore.js';
import { notifications } from '../../stores/appStore.js';
import { allNodes, allEdges, flowTriggers, scriptErrors } from '../../stores/flowStore.js';
import { hudDocs, hudRuntime } from '$lib/hudDocs.js';
import { gameState } from '$lib/gameState.js';
import { resultFacts, roundResult } from '$lib/roundBest.js';
import { entries as diagnosticEntries, redactSecrets } from '$lib/diagnostics.js';
import { sessionNow } from '$lib/sessionClock.js';
import { behaviourHost } from './aiExtensions.js';
import { sayTool, sayCall } from '../agent/toolFamilies.js'; // result-hints-profile
import {
	validateScene,
	explainNode,
	nodeRuntime,
	normalizePlaytest,
	walkSeconds,
	approachPoint,
	firedBetween,
	PLAYTEST_MAX_SECONDS
} from './runtimeCore.js';
import { watchMotion } from './motionInspect.js'; // 96 R4: feet, steps and slide
import { aiTool } from '../agent/catalog/index.js';

/** the tool names this module answers */
export const RUNTIME_TOOL_NAMES = ['inspect_runtime', 'validate_scene', 'logs', 'playtest'];
/** the read-only ones (viewers may run them; the connector's read scope allows them) */
export const RUNTIME_READ_TOOLS = ['inspect_runtime', 'validate_scene', 'logs'];

/** most log lines one call returns */
const LOGS_MAX = 100;
/** the eye above the floor while walking (m) */
const EYE = 1.6;
/** node types an action runs from only when their trigger fires (the rest also run with nothing wired) */
const TRIGGERED_ACTIONS = new Set(['setgamestate', 'travel', 'spawn', 'impulse', 'setvelocity', 'hudscreen', 'hudset', 'setcamera', 'attachsocket', 'joint']);

/** the trigger clock: synced seconds of the day (flowRuntime's syncedNow) */
const triggerNow = () => (sessionNow() % 86400000) / 1000;

/** @param {string} uuid */
const objectOf = (uuid) => /** @type {any} */ (get(objectsGroup))?.getObjectByProperty?.('uuid', uuid);

/** the socket tables, loaded once (flowSockets is a leaf; the kit's action set needs the kit catalog) */
/** @type {Promise<{isSource: (t: string) => boolean, isAction: (t: string) => boolean, isObjectEffect: (t: string) => boolean, isScriptValue: (data: any) => boolean, inputsOf: (t: string) => {name: string, type: string}[]}> | null} */
let typeInfoP = null;
function typeInfo() {
	typeInfoP ??= Promise.all([import('$lib/flowSockets'), import('$lib/kit/nodes.js').catch(() => null), import('./edgeHandles.js'), import('$lib/nodeCatalog'), import('$lib/moduleSDK'), import('$lib/scriptIO')]).then(([s, kit, eh, cat, sdk, sio]) => {
		/** @param {string} t */
		const inputsOf = (t) => s.inputHandles(t).map((name) => ({ name, type: s.inputType(t, name) }));
		/** @param {string} t */
		const isSource = (t) => s.outputType(t) === 'event' && !inputsOf(t).some((i) => i.type === 'event');
		const kitActions = kit?.KIT_ACTION_TYPES ?? new Set();
		/** @param {string} t */
		const isAction = (t) => TRIGGERED_ACTIONS.has(t) || kitActions.has(t);
		// 2.0-n3b step 2: the same edge checks create_flow_nodes runs, over the graph as it stands
		// 102b-papercuts: the per-frame effects that act only through an Object Selector (or their own graph's object)
		/** @param {string} t */
		const isObjectEffect = (t) => cat.animationTypes.includes(t) || !!sdk.moduleEffects[t] || t === 'script';
		return { isSource, isAction, inputsOf, isObjectEffect, isScriptValue: sio.isScriptValue, knownType: (/** @type {string} */ t) => !!cat.findNodeSpec(t), edgeTypeProblem: eh.edgeTypeProblem, edgeHandleProblems: eh.edgeHandleProblems };
	});
	return typeInfoP;
}

/** every object of the scene, by uuid (names, lights) */
function sceneObjects() {
	/** @type {Record<string, {name: string, type: string, light?: boolean, visible?: boolean, sensor?: boolean}>} */
	const out = {};
	const group = /** @type {any} */ (get(objectsGroup));
	group?.traverse?.((/** @type {any} */ o) => {
		if (o === group) return;
		out[o.uuid] = {
			name: String(o.name ?? ''),
			type: String(o.type ?? ''),
			...(o.isLight ? { light: true } : {}),
			...(o.visible === false ? { visible: false } : {}),
			...(o.userData?.physics?.sensor ? { sensor: true } : {}) // 2.0-n3b: On Enter / On Exit listen to sensors
		};
	});
	return out;
}

/** does the environment rig (or an HDRI) light the scene? */
function environmentLights() {
	let root = /** @type {any} */ (get(objectsGroup));
	while (root?.parent) root = root.parent;
	if (!root) return true;
	if (root.environment) return true;
	let lit = false;
	root.traverse?.((/** @type {any} */ o) => {
		if (!lit && o.isLight && !(o.parent && o.parent === get(objectsGroup)) && Number(o.intensity) > 0.05) lit = true;
	});
	return lit;
}

/** the HUD's element ids and screen ids + names */
function hudIndex() {
	/** @type {string[]} */
	const elements = [];
	/** @type {string[]} */
	const screens = [];
	for (const doc of Object.values(/** @type {any} */ (get(hudDocs)) ?? {}))
		for (const s of doc?.screens ?? []) {
			screens.push(String(s.id), String(s.name ?? ''));
			for (const el of s.elements ?? []) elements.push(String(el.id));
		}
	return { elements, screens };
}

/** the World runtimeCore reads @returns {Promise<import('./runtimeCore.js').World>} */
async function world() {
	const info = await typeInfo();
	const [scenePhysics, physics] = await Promise.all([import('$lib/scenePhysics').catch(() => null), import('$lib/physics').catch(() => null)]);
	const host = /** @type {any} */ (behaviourHost());
	/** @type {{name: string, issues: any[]}[]} */
	const behaviours = [];
	for (const n of allNodes()) {
		if (n.type !== 'behaviour' || typeof n.data?.code !== 'string') continue;
		let issues = [];
		try {
			issues = host?.lint ? host.lint(String(n.data.code)) : [];
		} catch {}
		behaviours.push({ name: String(n.data?.name ?? 'Behaviour'), issues });
	}
	const hud = hudIndex();
	return {
		nodes: allNodes(),
		edges: allEdges(),
		triggers: get(flowTriggers),
		now: triggerNow(),
		objects: sceneObjects(),
		selectorSet: (/** @type {any} */ data) => resolveSelector(data, get(objectsGroup)), // 102b-flows
		hudElements: hud.elements,
		hudScreens: hud.screens,
		play: scenePhysics ? get(scenePhysics.scenePlay) : undefined,
		// 78 F11: a walk scene with moving bodies does not start its world on Play by itself
		dynamicBodies: physics?.sceneHasDynamicBodies ? physics.sceneHasDynamicBodies() : undefined,
		envLit: environmentLights(),
		behaviours,
		...info
	};
}

// ---------------------------------------------------------------- inspect_runtime (R1)

/** the shared game shell, as read-only numbers */
function gameView() {
	const g = /** @type {any} */ (get(gameState));
	const result = resultFacts(get(roundResult)); // time, score and this device's best of the round that ended
	const vars = Object.fromEntries(Object.entries(g.vars ?? {}).slice(0, 40));
	return { state: g.state, round: g.round, ...(g.outcome ? { outcome: g.outcome } : {}), ...(result ? { result } : {}), vars };
}

/** who steps the physics, who decides the kit */
async function authorityView() {
	const [physics, kit] = await Promise.all([import('$lib/physics').catch(() => null), import('$lib/kit/runtime.js').catch(() => null)]);
	/** @type {any} */
	const out = {};
	if (physics) {
		const here = get(physics.simulating);
		const remote = get(physics.remoteSimulating);
		out.simulation = here ? { running: true, by: 'this page' } : remote ? { running: true, by: remote } : { running: false };
	}
	if (kit) {
		try {
			const d = /** @type {any} */ (kit.kitDebug());
			// 78-kit refusals ("<piece>.<op> refused: <reason>"), the newest few, once kitDebug carries them
			const refusals = Array.isArray(d.refusals) ? d.refusals.slice(-5) : null;
			out.kit = { authority: d.authority ?? null, me: d.me ?? null, ...(d.stats ? { stats: d.stats } : {}), ...kitDocSummary(d.doc), ...(refusals?.length ? { refusals } : {}) };
		} catch {}
	}
	return out;
}

/** the kit document, trimmed to what an agent reads (scores, round, pickups taken) @param {any} doc */
export function kitDocSummary(doc) {
	if (!doc || typeof doc !== 'object') return {};
	// 85 (78-kit Q6): the kit document is {rev, at, by, rids, slices: {piece: slice}} — the pieces
	// live under `slices` (walking the top level found none, so round / score / pickups never showed)
	const slices = doc.slices && typeof doc.slices === 'object' ? doc.slices : doc;
	/** @type {any} */
	const out = {};
	for (const [piece, state] of Object.entries(slices)) {
		if (!state || typeof state !== 'object') continue;
		const s = /** @type {any} */ (state);
		if (piece === 'pickups') out.pickups = { taken: Object.keys(s.taken ?? {}).length };
		else if (piece === 'score') out.score = { total: s.total, players: s.players ?? s.rows };
		// the round's state is its PHASE (menu, intro, playing, paused, won, lost, results)
		else if (piece === 'round') out.round = { phase: s.phase ?? s.state, number: s.round ?? s.number, ...(s.outcome ? { outcome: s.outcome } : {}) };
	}
	return Object.keys(out).length ? { doc: out } : {};
}

/** @param {any} args */
async function inspectRuntime(args) {
	const w = await world();
	const base = {
		playingHere: get(isLocked) === true,
		game: gameView(),
		...(await authorityView())
	};
	const host = /** @type {any} */ (behaviourHost());
	const behaviourErrs = (() => {
		try {
			return host?.errors?.() ?? [];
		} catch {
			return [];
		}
	})();
	const scriptErrs = Object.entries(/** @type {Record<string, string>} */ (get(scriptErrors))).slice(0, 10).map(([node, message]) => ({ node, message: String(message).slice(0, 200) }));
	const errors = [...behaviourErrs.slice(0, 10), ...scriptErrs];
	// 96 R4: how a rig moves — watch its feet for a few seconds of drawn frames
	if (args?.motion && typeof args.motion === 'object') {
		const ref = String(args.motion.object ?? args.motion.uuid ?? '').trim();
		if (!ref) return { error: 'motion: name the character (motion.object, its uuid or exact name)' };
		const o = objectOf(ref) ?? (get(objectsGroup)?.children ?? []).find((/** @type {any} */ c) => c.name === ref);
		if (!o) return { error: 'motion: ' + refProblem(ref) };
		const motion = await watchMotion(o, { seconds: args.motion.seconds, feet: Array.isArray(args.motion.feet) ? args.motion.feet : undefined });
		if ('error' in motion) return { error: motion.error };
		return { playingHere: base.playingHere, motion };
	}
	if (typeof args?.node === 'string' && args.node) return { ...base, ...explainNode(w, args.node), ...(errors.length ? { errors } : {}) };
	if (typeof args?.object === 'string' && args.object) {
		const o = objectOf(args.object);
		if (!o) return { error: 'no object with uuid "' + args.object.slice(0, 64) + '"' };
		// its own graph + every source in the scene that reaches it through a selector
		const mine = w.nodes.filter((n) => n.__graph === args.object);
		// 102b-flows: or a selector whose tag / group / name set includes it
		const viaSelector = w.nodes.filter(
			(n) => n.type === 'objectselector' && (isManySelector(n.data) ? resolveSelector(n.data, get(objectsGroup)).includes(args.object) : n.data?.selected === args.object)
		);
		const feeding = new Set(w.edges.filter((e) => viaSelector.some((s) => s.id === e.target)).map((e) => e.source));
		const related = [...mine, ...w.nodes.filter((n) => feeding.has(n.id))];
		const explained = related
			.filter((n) => w.isSource(n.type) || w.isAction(n.type))
			.slice(0, 12)
			.map((n) => explainNode(w, n.id))
			.map((x) => ({ node: x.node, why: x.why }));
		return {
			...base,
			object: { uuid: o.uuid, name: o.name, visible: o.visible !== false, ...(o.userData?.physics?.mode ? { physics: o.userData.physics.mode } : {}) },
			nodes: related.slice(0, 40).map((n) => nodeRuntime(w, n)),
			explain: explained,
			...(errors.length ? { errors } : {})
		};
	}
	// the overview: every source and action, most recently fired first
	const rows = w.nodes.filter((n) => w.isSource(n.type) || w.isAction(n.type) || n.type === 'counter' || n.type === 'latch' || n.type === 'once').map((n) => nodeRuntime(w, n));
	rows.sort((a, b) => (a.lastFired?.secondsAgo ?? Infinity) - (b.lastFired?.secondsAgo ?? Infinity));
	const limit = Math.max(1, Math.min(80, Number(args?.limit) || 40));
	return {
		...base,
		nodes: rows.slice(0, limit),
		...(rows.length > limit ? { more: rows.length - limit } : {}),
		hud: hudValues(),
		...(errors.length ? { errors } : {}),
		note: 'Read-only. Pass node (an id) or object (a uuid) for "why didn\'t it fire". Sources fire in Play; playtest (agent page) can make them fire.'
	};
}

/** what the HUD shows right now (element id -> value), capped */
function hudValues() {
	return Object.fromEntries(Object.entries(/** @type {Record<string, any>} */ (get(hudRuntime)) ?? {}).slice(0, 40).map(([k, v]) => [k, typeof v === 'object' && v !== null ? (v.text ?? v.value ?? v) : v]));
}

// ---------------------------------------------------------------- logs (R3)

/**
 * The page's log since a moment: diagnostics lines (errors, warnings, the console) and the toasts people saw.
 * @param {{since?: number, level?: string, limit?: number}} [args]
 */
export function logsTool(args = {}) {
	const since = Number.isFinite(Number(args.since)) ? Number(args.since) : 0;
	const order = ['debug', 'info', 'warn', 'error'];
	const floor = Math.max(0, order.indexOf(String(args.level ?? 'info')));
	const limit = Math.max(1, Math.min(LOGS_MAX, Number(args.limit) || 40));
	const lines = diagnosticEntries()
		.filter((e) => (e.last ?? e.t) > since && order.indexOf(e.level) >= floor)
		.map((e) => ({ at: e.last ?? e.t, level: e.level, scope: e.scope, text: redactSecrets(e.message + (e.data ? ' ' + e.data : '')).slice(0, 300), ...(e.n && e.n > 1 ? { times: e.n } : {}) }));
	const toasts = (/** @type {any[]} */ (get(notifications)) ?? [])
		.filter((n) => Number(n?.ts) > since)
		.map((n) => ({ at: Number(n.ts), level: 'toast', text: redactSecrets(String(n.text ?? '')).slice(0, 300) }));
	const all = [...lines, ...toasts].sort((a, b) => a.at - b.at);
	return { now: Date.now(), lines: all.slice(-limit), ...(all.length > limit ? { more: all.length - limit } : {}), note: 'Pass since (the "now" of this answer) next time for only what is new.' };
}

/** R3: the newest few for status(): errors and warnings, then toasts @returns {{at: number, level: string, text: string}[]} */
export function recentLogs(count = 5) {
	try {
		const all = logsTool({ level: 'warn', limit: count }).lines;
		const toasts = logsTool({ limit: 50 }).lines.filter((l) => l.level === 'toast').slice(-count);
		// fw-mcp-enhance M6: a toast is in both reads; each line once
		const seen = new Set();
		return [...all, ...toasts]
			.filter((l) => {
				const k = l.at + '|' + l.level + '|' + l.text;
				return seen.has(k) ? false : (seen.add(k), true);
			})
			.sort((a, b) => a.at - b.at)
			.slice(-count);
	} catch {
		return [];
	}
}

// ---------------------------------------------------------------- playtest (R2)

/** @param {number} ms */
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** @param {any} args */
async function playtest(args) {
	const { agentRequested } = await import('$lib/agent/agentMode.js');
	if (!agentRequested())
		return {
			error: 'playtest runs only on an agent page (the agent\'s own Play), never on a person\'s tab. Here ' + sayCall('play_mode', ' {do: "check"}') + ' runs a Play check (it asks the person first); validate_scene and inspect_runtime read without Play.',
			refused: true
		};
	const plan = normalizePlaytest(args?.steps);
	if ('error' in plan) return { error: plan.error };
	const camera = /** @type {any} */ (get(globalCamera));
	if (!camera) return { error: 'The 3D view is not ready yet.' };
	const [flow, playMode, diag] = await Promise.all([import('$lib/flowRuntime'), import('$lib/playMode'), Promise.resolve(diagnosticEntries)]);
	// gaps-play-3: a walk to an object ends `stop` m short of it (coming from the point before), on the floor there
	{
		let at = camera.position.toArray();
		for (const s of plan.steps) {
			if (!s.walk) continue;
			for (let i = 0; i < s.walk.length; i++) {
				const p = s.walk[i];
				if (!Array.isArray(p)) {
					const r = sceneRef(p.object);
					if ('error' in r) return { error: 'walk: ' + r.error };
					const c = new THREE.Box3().setFromObject(r.node).getCenter(new THREE.Vector3());
					s.walk[i] = approachPoint(at, c.toArray(), s.stop ?? 1);
					(s.targets ??= {})[i] = r.node.name || r.node.uuid;
				}
				at = [s.walk[i][0], at[1], s.walk[i][2]];
			}
		}
	}
	// gaps-hud-play (G1): a floor point [x, z] stands on the first surface under it (looked for from 2 m over the
	// walker's own feet, else from high above; nothing there = the walker's own height)
	if (plan.steps.some((s) => s.walk?.some((/** @type {any} */ p) => p[1] === null))) {
		const { surfaceBelow } = await import('$lib/playHere');
		let feet = camera.position.y - EYE;
		for (const s of plan.steps) {
			if (!s.walk) continue;
			s.walk = s.walk.map((/** @type {any} */ p) => {
				if (p[1] !== null) return ((feet = p[1]), p);
				const y = surfaceBelow([p[0], feet + 2, p[2]]) ?? surfaceBelow([p[0], 1e4, p[2]]) ?? feet;
				feet = y;
				return [p[0], y, p[2]];
			});
		}
	}
	// budget: the walks at their speeds plus the waits
	let from = camera.position.toArray();
	let seconds = plan.seconds;
	for (const s of plan.steps)
		if (s.walk) {
			seconds += walkSeconds([from[0], from[1] - EYE, from[2]], s.walk, s.speed);
			from = [...s.walk[s.walk.length - 1]];
			from[1] += EYE;
		}
	if (seconds > PLAYTEST_MAX_SECONDS) return { error: 'that playtest would take ' + Math.round(seconds) + ' s; at most ' + PLAYTEST_MAX_SECONDS + ' s (split it into several calls)' };

	const startedAt = Date.now();
	const before = structuredClone(get(flowTriggers));
	const gameBefore = gameView();
	const wasPlaying = get(isLocked) === true;
	if (!wasPlaying) {
		playMode.requestPlay({ flat: true });
		for (let i = 0; i < 20 && get(isLocked) !== true; i++) await sleep(50);
	}
	// gaps-play-4: Play looks through its OWN camera (the player's), which can arrive a moment after Play began: every
	// step moves the camera Play reads NOW, or the pads, the talk and every area check would see a walker standing still
	const walkerNow = () => /** @type {any} */ (get(globalCamera)) ?? camera;
	/** @type {any[]} */
	const log = [];
	// gaps-play-3: what the walk reached that is not a flow node: Checkpoint pads (this player's respawn point
	// moved) and the dialogue lines that showed
	const [cps, talk] = await Promise.all([import('$lib/gameLevels/checkpoints.js'), import('$lib/dialogue/view.js')]);
	/** @type {string[]} */
	const checkpoints = [];
	/** @type {{speaker: string, text: string, choices?: string[]}[]} */
	const dialogue = [];
	let cpSeen = get(cps.checkpointPoint);
	const offCp = cps.checkpointPoint.subscribe((v) => {
		if (v && v !== cpSeen && v.kind === 'checkpoint') checkpoints.push(v.name);
		cpSeen = v;
	});
	let lineSeen = '';
	const offTalk = talk.dialogueView.subscribe((v) => {
		if (!v || v.key === lineSeen || dialogue.length >= 20) return;
		lineSeen = v.key;
		dialogue.push({ speaker: v.speaker, text: String(v.text).slice(0, 160), ...(v.choices?.length ? { choices: v.choices.slice(0, 6) } : {}) });
	});
	try {
		for (const s of plan.steps) {
			if (s.walk) {
				for (const p of s.walk) {
					const to = [p[0], p[1] + EYE, p[2]];
					let walker = walkerNow();
					const start = walker.position.toArray();
					const dist = Math.hypot(to[0] - start[0], to[1] - start[1], to[2] - start[2]);
					const steps = Math.max(1, Math.ceil(dist / s.speed / 0.1));
					for (let i = 1; i <= steps; i++) {
						const t = i / steps;
						walker = walkerNow();
						walker.position.set(start[0] + (to[0] - start[0]) * t, start[1] + (to[1] - start[1]) * t, start[2] + (to[2] - start[2]) * t);
						walker.updateMatrixWorld?.();
						await sleep(100);
					}
				}
				const last = s.walk.length - 1;
				log.push({ did: 'walked to', at: s.walk[last].map((/** @type {number} */ v) => Math.round(v * 100) / 100), ...(s.targets?.[last] ? { near: s.targets[last] } : {}) });
			} else if (s.look) {
				const walker = walkerNow();
				walker.lookAt(s.look[0], s.look[1], s.look[2]);
				walker.updateMatrixWorld?.();
				log.push({ did: 'looked at', at: s.look });
			} else if (s.click || s.grab) {
				const uuid = s.click ?? s.grab;
				const o = objectOf(uuid);
				if (!o) {
					log.push({ did: s.click ? 'click' : 'grab', error: refProblem(uuid) });
					continue;
				}
				const reached = s.click ? flow.fireObjectClick(uuid) : flow.fireObjectGrab(uuid);
				log.push({ did: s.click ? 'clicked' : 'grabbed', object: o.name || uuid, reached, ...(reached ? {} : { note: 'nothing listens for a ' + (s.click ? 'click' : 'grab') + ' on it (no On ' + (s.click ? 'Click' : 'Grab') + ' reaches it)' }) });
				await sleep(150);
			} else if (s.hud) {
				flow.fireHudButton(s.hud);
				log.push({ did: 'pressed HUD button', element: s.hud });
				await sleep(150);
			} else if (s.key) {
				window.dispatchEvent(new KeyboardEvent('keydown', { code: s.key, key: s.key }));
				await sleep(s.hold * 1000);
				window.dispatchEvent(new KeyboardEvent('keyup', { code: s.key, key: s.key }));
				log.push({ did: 'pressed key', key: s.key });
			} else if (s.wait !== undefined) {
				await sleep(s.wait * 1000);
				log.push({ did: 'waited', seconds: s.wait });
			}
		}
		await sleep(300); // a pulse made by the last step reaches its consumers on the next ticks
	} finally {
		offCp();
		offTalk();
		if (!wasPlaying && args?.stayInPlay !== true) playMode.exitPlay();
	}
	const nodesNow = allNodes();
	const byId = new Map(nodesNow.map((n) => [n.id, n]));
	const fired = firedBetween(before, get(flowTriggers), (id) => byId.get(id), (u) => String(objectOf(u)?.name ?? ''));
	const errors = diag()
		.filter((e) => (e.last ?? e.t) >= startedAt && (e.level === 'error' || e.level === 'warn'))
		.slice(-15)
		.map((e) => ({ level: e.level, text: redactSecrets(e.message).slice(0, 200) }));
	const host = /** @type {any} */ (behaviourHost());
	const behaviourErrs = (host?.errors?.() ?? []).filter((/** @type {any} */ e) => !Number.isFinite(e.at) || e.at >= startedAt).slice(0, 10);
	return {
		steps: log,
		fired: fired.slice(0, 60),
		...(fired.length > 60 ? { moreFired: fired.length - 60 } : {}),
		game: { before: gameBefore, after: gameView() },
		hud: hudValues(),
		...(checkpoints.length ? { checkpoints } : {}),
		...(dialogue.length ? { dialogue } : {}),
		...(errors.length || behaviourErrs.length ? { errors: [...errors, ...behaviourErrs] } : {}),
		seconds: Math.round((Date.now() - startedAt) / 100) / 10,
		note: fired.length || checkpoints.length || dialogue.length ? undefined : 'Nothing fired. ' + sayCall('inspect_runtime', ' {node}') + ' says why a node did not.'
	};
}

// ---------------------------------------------------------------- the dispatch

/** @param {string} name @param {any} args @param {any} [opts] @returns {Promise<any>} */
export async function runtimeTool(name, args, opts) {
	switch (name) {
		case 'inspect_runtime':
			return inspectRuntime(args ?? {});
		case 'validate_scene': {
			const r = validateScene(await world());
			return { ...r, say: r.issues.length ? r.issues.length + ' thing(s) to fix, ' + r.issues.filter((i) => i.level === 'error').length + ' that stop the game working.' : 'Nothing found that would stop the game working.' };
		}
		case 'logs':
			return logsTool(args ?? {});
		case 'playtest':
			return playtest(args ?? {});
		default:
			return { error: 'unknown tool ' + name };
	}
}

/**
 * 2.0 (AGEN-15): screenshot {mode: "photo"}, the old take_photo. Not a tool of its own: tpAgent.screenshot calls it
 * for a photo-mode call (contract.js isPhotoShot), so the connector's tab and an agent page share the one path.
 * video = a sequence filmed frame by frame into the Library (110-tour).
 * @param {any} args @param {any} [opts]
 */
export function photoTool(args, opts) {
	if (args?.video !== undefined) return takeVideoTool(args ?? {}, opts);
	return takePhotoTool(args ?? {});
}

/**
 * 98 P2 (98-photo): a path-traced still of the person's CURRENT view (`screenshot {mode: "photo"}`).
 * Runs in this tab (or a PC peer's when this is a Quest / weak phone; else a plain raster still), never
 * moves anybody's view; `save` files the PNG in the Library under Scene shots/<scene>.
 * @param {any} args
 */
async function takePhotoTool(args) {
	const m = await import('$lib/photo/photoMode.js');
	const s = await m.startPhoto({ samples: args.samples, seconds: args.seconds, denoise: args.denoise });
	if (s.status !== 'done' || !s.blob) return { error: s.error || 'No photo was made.' };
	/** @type {any} */
	let saved = null;
	if (args.save === true) saved = await m.savePhotoToScene().catch((/** @type {any} */ e) => ({ error: String(e?.message ?? e) }));
	const image_url = await new Promise((res) => {
		const r = new FileReader();
		r.onload = () => res(String(r.result));
		r.onerror = () => res('');
		r.readAsDataURL(/** @type {Blob} */ (s.blob));
	});
	const where = s.place === 'peer' ? 'on a PC in the session' : s.place === 'raster' ? 'as a normal still (this device cannot path-trace)' : 'path-traced here';
	return {
		say: 'Took a photo of your view, ' + where + (s.samples ? ', ' + s.samples + ' samples' : '') + (saved && !saved.error ? ', saved to the Library.' : '.'),
		place: s.place,
		...(s.place !== 'here' && s.why ? { why: s.why } : {}),
		samples: s.samples,
		ms: s.ms,
		width: s.width,
		height: s.height,
		reason: s.reason,
		...(s.notes.length ? { notShown: s.notes.map((n) => n.note) } : {}),
		...(saved ? { saved } : {}),
		image_url
	};
}

/** 110-tour: a film is given up only when no new frame came for this long (a slow, software-drawn page is not a stall) */
const VIDEO_STALL_MS = 60000;
/** 110-tour: one call waits at most this long; a longer film answers its progress and keeps filming */
const VIDEO_WAIT_MS = 100000;
/** @type {{seq: string, done: Promise<any>, result: any, progress: () => number} | null} the film being rendered */
let videoJob = null;

/**
 * 110-tour: screenshot {mode: "photo", video: {sequence, format?, resolution?, fps?}} — the sequence filmed FRAME BY FRAME (the
 * Recording dialog's Timeline mode: offlineRender.js) into Library ▸ Recordings, shared with the session. The
 * download stays the person's own press. On an agent page it films there (nobody's view moves); in the person's
 * tab the film takes over their view while it renders, so it asks first (show's camera question).
 * @param {any} args @param {{person?: boolean, personTab?: boolean, by?: string, owner?: string}} [opts] `person` = the in-app
 *   assistant, `personTab` = a connected app's call answered in the person's tab: both film on the person's screen
 */
async function takeVideoTool(args, opts) {
	const onPersonsScreen = !!(opts?.person || opts?.personTab);
	const v = args.video && typeof args.video === 'object' ? args.video : {};
	const ref = typeof v.sequence === 'string' ? v.sequence.trim() : '';
	if (!ref) return { error: 'video: {sequence (id or name), name?, format?: mp4 | webm | gif | webp, resolution?, fps?}' };
	const { get } = await import('svelte/store');
	const { sequences } = await import('../sequences');
	const all = /** @type {Record<string, any>} */ (get(sequences));
	const seq = all[ref] ?? Object.values(all).find((s) => String(s.name).toLowerCase() === ref.toLowerCase());
	if (!seq) return { error: 'video: no sequence "' + ref + '" (list_sequences names them)' };
	const core = await import('$lib/recording/recordingCore.js');
	const format = v.format === undefined ? 'mp4' : String(v.format).toLowerCase();
	if (!['mp4', 'webm', 'gif', 'webp'].includes(format)) return { error: 'video.format: mp4 (default), webm, gif or webp' };
	if (v.resolution !== undefined && !core.RESOLUTIONS.some((r) => r.id === v.resolution)) return { error: 'video.resolution: ' + core.RESOLUTIONS.map((r) => r.id).join(', ') };
	if (v.fps !== undefined && !core.FPS_CHOICES.includes(Number(v.fps))) return { error: 'video.fps: ' + core.FPS_CHOICES.join(', ') };
	const film = async () => {
		const rec = await import('$lib/recording/offlineRender.js');
		const { recordingState } = await import('$lib/recording/recordingStores.js');
		// the agent page draws in software: a small film unless the AI asked for a size
		const resolution = v.resolution !== undefined ? v.resolution : onPersonsScreen ? undefined : '480p';
		// the film's length is the sequence's (the Recording dialog does the same when a sequence is picked)
		const duration = Math.min(core.MAX_DURATION, Math.max(core.MIN_DURATION, Number(seq.duration) || core.MIN_DURATION));
		// 77 K6: captions burned into the frames, as a .vtt file beside the video, both or none (default: the person's dialog choice)
		const cap = v.captions === undefined ? null : String(v.captions).toLowerCase();
		if (cap !== null && !['burn', 'file', 'both', 'none'].includes(cap)) return { error: 'video.captions: burn, file (a .vtt beside the video), both or none' };
		const capPrefs = cap === null ? {} : { captions: cap === 'burn' || cap === 'both', captionsFile: cap === 'file' || cap === 'both' };
		const override = { ...capPrefs, mode: /** @type {'timeline'} */ ('timeline'), sequence: seq.id, format, duration, ...(typeof v.name === 'string' ? { name: v.name } : {}), ...(resolution !== undefined ? { resolution } : {}), ...(v.fps !== undefined ? { fps: Number(v.fps) } : {}) };
		if (videoJob && videoJob.seq !== seq.id) return { error: 'video: another sequence is being filmed (' + Math.round(videoJob.progress() * 100) + ' %); ask again when it is done' };
		if (!videoJob) {
			const started = await rec.startExport(override);
			if (!started) return { error: 'video: ' + (/** @type {any} */ (get(recordingState)).error || 'the export did not start') };
			/** @type {any} */
			const job = { seq: seq.id, result: null, progress: () => Number(/** @type {any} */ (get(recordingState)).progress) || 0 };
			job.done = new Promise((resolve) => {
				/** @type {() => void} */
				let stop = () => {};
				let seen = -1;
				let lastMove = Date.now();
				const watch = setInterval(() => {
					const at = Number(/** @type {any} */ (rec.exportDebug?.() ?? {}).frame);
					if (at !== seen) {
						seen = at;
						lastMove = Date.now();
						return;
					}
					if (Date.now() - lastMove < VIDEO_STALL_MS) return;
					clearInterval(watch);
					stop();
					const dbg = /** @type {any} */ (rec.exportDebug?.() ?? {});
					const st = /** @type {any} */ (get(recordingState));
					const pct = Math.round((Number(st.progress) || 0) * 100);
					rec.cancelExport();
					resolve({ status: 'timeout', error: 'video: no new frame for ' + Math.round(VIDEO_STALL_MS / 1000) + ' s (stalled at ' + pct + ' %, status ' + st.status + '; a hidden tab pauses it)', ...(dbg && typeof dbg === 'object' ? { debug: dbg } : {}) });
				}, 2000);
				stop = recordingState.subscribe((st) => {
					if (st.status !== 'done' && st.status !== 'error' && st.status !== 'idle') return;
					clearInterval(watch);
					queueMicrotask(() => stop());
					resolve(st);
				});
			}).then((r) => (job.result = r));
			videoJob = job;
		}
		const job = /** @type {NonNullable<typeof videoJob>} */ (videoJob);
		/** @type {any} */
		const end = await Promise.race([job.done, new Promise((r) => setTimeout(() => r(null), VIDEO_WAIT_MS))]);
		if (!end) {
			const pct = Math.round(job.progress() * 100);
			const dbg = /** @type {any} */ (rec.exportDebug?.() ?? {});
			return { filming: { sequence: seq.name, progress: pct, ...(Number.isFinite(dbg.frame) ? { frame: dbg.frame, frames: dbg.frames } : {}) }, debug: dbg, say: 'Still filming "' + seq.name + '" (' + pct + ' %).', note: 'ask again with the same screenshot {mode: "photo", video: {sequence}} for the result; it keeps filming meanwhile' };
		}
		videoJob = null;
		if (end.status === 'timeout') return { error: end.error, ...(end.debug ? { debug: end.debug } : {}) };
		if (end.status !== 'done' || !end.result) return { error: 'video: ' + (end.error || 'the export stopped') };
		const r = end.result;
		/** @type {any} */
		let library = null;
		if (r.itemId) {
			const ex = await import('../explorer');
			const item = /** @type {any[]} */ (get(ex.explorerItems)).find((it) => it.id === r.itemId);
			if (item?.hash) {
				const { sendAsset } = await import('../assetShare');
				void sendAsset(item.hash);
			}
			library = { folder: 'Recordings', name: r.name, ...(item?.hash ? { hash: item.hash } : {}) };
		}
		return {
			say: 'Filmed "' + seq.name + '": ' + r.width + ' x ' + r.height + ', ' + Math.round(r.durationMs / 100) / 10 + ' s' + (library ? ', in the Library under Recordings.' : '.'),
			video: { name: r.name, format: r.format, seconds: Math.round(r.durationMs / 100) / 10, width: r.width, height: r.height, fps: r.fps, frames: r.frames, written: r.written ?? r.frames, bytes: r.bytes, exact: !!r.exact, ...(r.held ? { heldForClips: r.held } : {}) },
			...(r.vtt ? { captionsFile: { name: r.vtt.name, cues: r.vtt.cues } } : {}),
			...(library ? { library } : {}),
			...(r.savedNote ? { note: r.savedNote } : {}),
			download: 'the person downloads it from the Library (Recordings) or the Recording panel: the last press is theirs'
		};
	};
	if (!onPersonsScreen) return film();
	// the person's tab: the film looks through the sequence's shots on THEIR screen while it renders
	const { gateShowKind } = await import('./showTool.js');
	return gateShowKind('camera', args, String(opts?.by || 'The assistant'), film, opts?.owner);
}

/** the assistant's OpenAI-format schemas */
export const RUNTIME_AI_TOOLS = [
	aiTool('inspect_runtime'),
	aiTool('validate_scene'),
	aiTool('logs'),
	aiTool('playtest')
];

/** the system-prompt line */
export const RUNTIME_PROMPT =
	'\nAfter building a game, call validate_scene and fix what it reports; inspect_runtime {node} says why a node did not fire; playtest (agent page) plays it; logs shows errors. Never start the simulation yourself unless the person asks.';
