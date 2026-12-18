// keyboard-nav: what the palette searches besides commands (objects in the scene, Explorer
// files) and what a pick does. Lazy with the palette; nothing else imports it.
import { get } from 'svelte/store';
import { tick } from 'svelte';
import { objectsGroup } from '../stores/sceneStore';
import { isTransient } from './transientObjects';
import { focusObject, selectObject } from './objectActions';
import { focusViewport, focusablesIn } from './keyboardNav';
import { explorerItems, revealItem, requestOpenItem } from './explorer';
import { showPanel } from './panelToggles';
import { sessionHost } from './connectionState';
import { sessionVolumes } from './sessionVolumeState';
import { showChoice } from './confirmDialog';
import { currentLevel } from './levels';
import { sceneAtRisk } from './sceneOpenGuard';
import { openPeerCount } from './scenePrivacy';
import { sceneNameShared } from './projectManifest';

/** @typedef {import('./commandRank').Command & {uuid?: string, itemId?: string}} Entry */

/** the same top-level list the object search (Space) offers @returns {Entry[]} */
export function objectEntries() {
	const children = /** @type {any} */ (get(objectsGroup))?.children ?? [];
	return children
		.filter((/** @type {any} */ c) => !isTransient(c))
		.map((/** @type {any} */ c) => ({ id: 'object:' + c.uuid, uuid: c.uuid, kind: 'object', label: c.name || c.type, detail: c.type, run: () => {} }));
}

/** @returns {Entry[]} */
export function fileEntries() {
	return get(explorerItems).map((i) => ({ id: 'file:' + i.id, itemId: i.id, kind: 'file', label: i.name, detail: i.kind, run: () => {} }));
}

/** Enter / Shift+Enter / Ctrl+Enter on an object
 * @param {string} uuid @param {'go' | 'frame' | 'inspect'} how */
export async function pickObject(uuid, how) {
	if (how === 'frame') return focusObject(uuid);
	selectObject(uuid, how === 'inspect');
	if (how === 'go') {
		focusObject(uuid);
		focusViewport(); // Tab for mesh edit works next
		return;
	}
	// the Inspector may still be mounting (lazy): wait a few frames for its first control
	for (let i = 0; i < 30; i++) {
		await tick();
		const panel = document.getElementById('inspector');
		const first = panel && focusablesIn(panel)[0];
		if (first) return first.focus();
		await new Promise((r) => requestAnimationFrame(r));
	}
}

/** Enter on a file: show it in the Explorer @param {string} itemId */
export function showFile(itemId) {
	showPanel('explorer');
	revealItem(itemId);
}

/**
 * Ctrl+Enter on a file: open it the way its card does. A scene's card already asks (unsaved work,
 * a guest's session, a scene the session has not seen); the one case it passes silently is a live
 * session on a clean, known scene, which this asks first.
 * @param {string} itemId
 */
export async function openFile(itemId) {
	const item = get(explorerItems).find((i) => i.id === itemId);
	if (!item) return;
	const guest = get(sessionHost) && get(sessionVolumes).length; // the card asks a guest itself
	if (item.kind === 'scene' && get(currentLevel)?.hash !== item.hash && !guest && openPeerCount()) {
		const name = item.name.replace(/\.tpscene$/i, '');
		if (!sceneAtRisk() && sceneNameShared(name)) {
			const choice = await showChoice({ title: `Open "${name}"?`, message: '', choices: [{ value: 'open', label: 'Open' }] });
			if (!choice) return;
		}
	}
	showFile(itemId);
	requestOpenItem(itemId);
}
