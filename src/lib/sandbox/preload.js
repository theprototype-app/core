// 69 — START THE GUEST ENGINE WITH THE SCENE THAT NEEDS IT. The engine (engine.js) loads lazily on the
// first script call, which put its whole download + compile AFTER the scene had finished building:
// the first script ran ~2.5 s after a game opened. A scene that carries code starts the load the moment
// it starts to arrive, so the engine loads while the objects build. A scene with no code loads nothing
// (no idle preload for every scene). A LEAF beside engine.js: it only reads the payload.

import { get } from 'svelte/store';
import { sandboxNow, sandboxReady, holdForeign } from './engine.js';
import { libraryProvider } from '../cloudHooks.js';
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
	} catch {
		// nothing noted: the texts are still met when they compile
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

/** 116 moderation (SR M9): a scene being opened, joined or played is matched against the library's deny-list
 * (only when a provider offers `denylist`); foreign code waits for the answer. Never throws. @param {any} payload */
export function denyCheckFor(payload) {
	try {
		const p = get(libraryProvider);
		if (!p || typeof p.denylist !== 'function' || !payload || typeof payload !== 'object') return;
		holdForeign(import('../community/denyCheck.js').then((m) => m.checkScene(payload, p)));
	} catch {
		// the check is the plugin's; a failure leaves the scene as it was
	}
}
