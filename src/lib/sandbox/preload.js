// 69 — START THE GUEST ENGINE WITH THE SCENE THAT NEEDS IT. The engine (engine.js) loads lazily on the
// first script call, which put its whole download + compile AFTER the scene had finished building:
// the first script ran ~2.5 s after a game opened. A scene that carries code starts the load the moment
// it starts to arrive, so the engine loads while the objects build. A scene with no code loads nothing
// (no idle preload for every scene). A LEAF beside engine.js: it only reads the payload.

import { get } from 'svelte/store';
import { sandboxNow, sandboxReady, holdForeign } from './engine.js';
import { libraryProvider, cloudPluginExpected, rolesPending, whenRolesSettled } from '../cloudHooks.js';
import { builtinCodeActive } from '../builtinCode.js';
import { CODE_NODE_TYPES } from '../graphContract.js';
import { codeTextsOf, noteArrivedCode, ARRIVED_TEXTS } from './madeHere.js';

/** the nodes that run in the guest: the ones holding their own code, and an older file's custom node (upgrade step U09 makes it a code node on load) */
const CODE_NODES = new Set([...CODE_NODE_TYPES, 'customnode']);

/** @param {any} nodes */
function nodesCarryCode(nodes) {
	return (
		Array.isArray(nodes) &&
		nodes.some((node) => CODE_NODES.has(node?.type) || builtinCodeActive(node))
	);
}

/** a HUD "Custom (code)" element anywhere in a HUD documents map (screens → elements, bounded walk)
 * @param {any} value @param {number} depth */
function hudCarriesCode(value, depth = 0) {
	if (!value || typeof value !== 'object' || depth > 6) return false;
	if (value.kind === 'custom' && typeof value.code === 'string' && value.code.trim()) return true;
	for (const child of Array.isArray(value) ? value : Object.values(value))
		if (hudCarriesCode(child, depth + 1)) return true;
	return false;
}

/** Does a scene payload (a session / .tpscene, or a peer's nodes / huds snapshot) carry code the guest runs?
 * @param {any} payload a session payload, or a `nodes` / `huds` message */
export function payloadCarriesCode(payload) {
	if (!payload || typeof payload !== 'object') return false;
	if (nodesCarryCode(payload.nodes)) return true;
	if (payload.graphs && typeof payload.graphs === 'object')
		for (const graph of Object.values(payload.graphs))
			if (nodesCarryCode(graph?.nodes)) return true;
	return hudCarriesCode(payload.hud) || hudCarriesCode(payload.huds);
}

/** every code text of a payload's nodes (scene and object graphs) and HUD documents: remembered as arrived,
 * so a text by other people that never compiles here still cannot be promoted. Never throws. @param {any} payload */
function noteArrived(payload) {
	try {
		if (!payload || typeof payload !== 'object') return;
		/** @type {unknown[]} */
		const parts = [payload.nodes, payload.hud, payload.huds, payload.nodeLibrary];
		if (payload.graphs && typeof payload.graphs === 'object') for (const g of Object.values(payload.graphs)) parts.push(/** @type {any} */ (g)?.nodes);
		const texts = codeTextsOf(parts, ARRIVED_TEXTS).texts;
		if (texts.length) noteArrivedCode(texts);
	} catch {
		// nothing noted: the texts are still met when they compile
	}
}

/**
 * One wire message that can carry code (a node made or changed, one HUD document, one object, a behaviour):
 * every code text in it is remembered as arrived before it is applied, whether or not it ever compiles here.
 * Never throws. @param {any} data
 */
export function noteArrivedMessage(data) {
	try {
		const texts = codeTextsOf(data, ARRIVED_TEXTS).texts;
		if (texts.length) noteArrivedCode(texts);
		// 116 moderation: code a peer sends after the scene (an object, a node, a behaviour) is matched like the scene was
		if (texts.length && readsDenyList(get(libraryProvider)) && texts.some((t) => !messageSeen.has(t))) {
			if (messageSeen.size + texts.length > MESSAGE_SEEN_MAX) messageSeen.clear();
			for (const t of texts.slice(0, MESSAGE_SEEN_MAX)) messageSeen.add(t);
			denyCheckFor({ objects: [data] }, false);
		}
	} catch {
		// nothing noted: the texts are still met when they compile
	}
}

/** code texts of wire messages already matched on this page: an object that moves sends its code again and again */
const MESSAGE_SEEN_MAX = 4000;
/** @type {Set<string>} */
const messageSeen = new Set();

/** A peer's scene panels (their scripts are code too): matched against the list like a scene's. Never throws.
 * @param {any} data a `scenepanels` message */
export function noteArrivedPanels(data) {
	try {
		const list = Array.isArray(data?.list) ? data.list : [];
		if (list.some((/** @type {any} */ p) => typeof p?.script === 'string' && p.script)) denyCheckFor({ scenePanels: list }, false);
	} catch {
		// nothing checked: the panels are applied as they came
	}
}

/** Start loading the engine now if this payload will need it. Never throws, never waits.
 * @param {any} payload @returns {boolean} whether a load was started (or the engine is already there) */
export function preloadSandboxFor(payload) {
	denyCheckFor(payload);
	noteArrived(payload);
	if (sandboxReady()) return true;
	try {
		if (!payloadCarriesCode(payload)) return false;
		sandboxNow();
		return true;
	} catch {
		return false;
	}
}

/** @param {any} p */
const readsDenyList = (p) => !!p && typeof p.denylist === 'function';

// The provider comes with the cloud plugin, and the plugin loads BESIDE the app: a scene that opens at boot (a play
// page, a link, a kept scene) can arrive first. Such a scene is kept here and checked the moment the provider is
// there; while the plugin has yet to speak, its foreign code waits for that (holdForeign's own limit applies).
const MAX_WAITING = 32;
/** how long that wait may last: a little over the plugin's own time limit (cloudPlugin PLUGIN_WAIT_MS), which ends it anyway */
const PLUGIN_HOLD_MS = 31_000;
/** scenes that arrived before the provider did, newest last @type {any[]} */
let waiting = [];
/** the wait of those scenes' foreign code @type {{promise: Promise<void>, done: () => void} | null} */
let arrival = null;

/** @param {any} payload */
function waitForProvider(payload) {
	if (!cloudPluginExpected()) return; // core alone: no library, nothing to wait for
	if (!waiting.includes(payload)) waiting.push(payload); // one open passes the same payload more than once
	if (waiting.length > MAX_WAITING) waiting.shift();
	if (!rolesPending()) return; // the plugin spoke and brought no list: a later provider still checks `waiting`
	if (!arrival) {
		/** @type {() => void} */
		let done = () => {};
		/** @type {Promise<void>} */
		const promise = new Promise((resolve) => (done = resolve));
		const mine = (arrival = { promise, done });
		void whenRolesSettled().then(() => {
			// a provider that came with the plugin took `arrival` over (below) and ends the wait after its check
			if (arrival === mine) {
				arrival = null;
				done();
			}
		});
	}
	holdForeign(arrival.promise, PLUGIN_HOLD_MS);
}

libraryProvider.subscribe((p) => {
	if (!readsDenyList(p) || (!waiting.length && !arrival)) return;
	const due = waiting;
	const wait = arrival;
	waiting = [];
	arrival = null;
	const checks = import('../community/denyCheck.js')
		.then((m) => Promise.all(due.map((payload) => m.checkScene(payload, p))))
		.catch(() => {
			// the check itself did not load: the scenes stay due for the next provider
			waiting = [...due, ...waiting].slice(-MAX_WAITING);
		});
	holdForeign(checks);
	void checks.then(() => wait?.done());
});

/** tests only */
export const denyWaitDebug = {
	waiting: () => waiting.length,
	reset() {
		waiting = [];
		messageSeen.clear();
		arrival?.done();
		arrival = null;
	}
};

/** 116 moderation (SR M9): a scene being opened, joined or played is matched against the library's deny-list
 * (only when a provider offers `denylist`); foreign code waits for the answer. A scene that is here before the
 * plugin's provider is checked when the provider arrives (`early` false: not kept, for single wire messages, which
 * are held until the plugin has spoken anyway). Never throws. @param {any} payload @param {boolean} [early] */
export function denyCheckFor(payload, early = true) {
	try {
		if (!payload || typeof payload !== 'object') return;
		const p = get(libraryProvider);
		if (!p) return early ? waitForProvider(payload) : undefined;
		if (!readsDenyList(p)) return;
		holdForeign(import('../community/denyCheck.js').then((m) => m.checkScene(payload, p)));
	} catch {
		// the check is the plugin's; a failure leaves the scene as it was
	}
}
