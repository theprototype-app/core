import { ownSoundOf } from './worldSound/surfaces.js';
import { mapPreviewUrl } from './loadGuard.js';
import { writable, get } from 'svelte/store';
import { flowGraphs, allNodes } from '../stores/flowStore';
import { objectsGroup } from '../stores/sceneStore';
import { itemByHash } from './explorer';
import { music } from './sceneMusic';
import { sceneClearHandlers } from './sdk/registries.js';

// Scene asset manifest (108, quiz: DERIVED): the Explorer's 'Scene' folder is
// a live VIEW computed from what the replicated scene references — sound-node
// hashes (audio/), script-node code (config/), material texture maps
// (textures/). Nothing here syncs on its own: the references already
// replicate, so the manifest is identical on every peer by construction and
// entries vanish the moment nothing references them (clean state for free).

/** @type {import('svelte/store').Writable<any[]>}
 * entries: {id, group: 'audio'|'config'|'textures', name, kind,
 *           hash?, itemId?, nodeId?, uuid?, dataUrl?, derived} */
export const sceneAssets = writable([]);
/** the pending recompute @type {any} */
let timer = null;

/**
 * 23-D1: sources OTHER than sound nodes and the music track. The hard-coded branches below
 * made every device's sample reference invisible to the manifest - so a .tpscene export
 * bundled no bytes for them and a template would load silent. A source returns
 * `[{hash, name, kind?}]` for what it references right now; audioDevices registers one
 * that asks each device KIND's `assets(params)`. @type {Set<() => any[]>} */
const sources = new Set();
/** @param {() => any[]} fn @returns {() => void} disposer */
export function registerSceneAssetSource(fn) {
	sources.add(fn);
	schedule();
	return () => {
		sources.delete(fn);
		schedule();
	};
}

/**
 * 56 C10/C8: sources of WHOLE entries for groups other than the built-in three — Scene ▸ chats (each
 * chat as a `.tpchat` card) and Scene ▸ references (kept chat pictures). An entry with a `hash` is
 * bundled by exportSessionZip like any asset; one without is a reading of scene data.
 * @type {Set<() => any[]>} */
const entrySources = new Set();
/** @param {() => any[]} fn @returns {() => void} disposer */
export function registerSceneEntrySource(fn) {
	entrySources.add(fn);
	schedule();
	return () => {
		entrySources.delete(fn);
		schedule();
	};
}
/** recompute NOW: a private scene was just left, and its files must not count for the 400 ms the list lags */
export function refreshSceneAssetsNow() {
	clearTimeout(timer);
	compute();
}
/** recompute soon (a source's data changed) */
export function refreshSceneAssets() {
	schedule();
}

function compute() {
	/** @type {any[]} */
	const out = [];
	for (const source of entrySources) {
		try {
			for (const entry of source() ?? []) if (entry?.id && entry?.group) out.push({ ...entry, itemId: entry.hash ? (itemByHash(entry.hash)?.id ?? null) : null });
		} catch (error) {
			console.log('scene entry source failed', error);
		}
	}
	const seenAudio = new Set();
	/** 36-code: a script FILE bound to several nodes is ONE asset, listed under its own name */
	const seenFiles = new Set();
	for (const source of sources) {
		let refs = [];
		try {
			refs = source() ?? [];
		} catch (error) {
			console.log('scene asset source failed', error);
		}
		for (const ref of refs) {
			const hash = typeof ref?.hash === 'string' ? ref.hash : '';
			if (!hash || seenAudio.has(hash)) continue;
			seenAudio.add(hash);
			out.push({
				id: 'audio:' + hash,
				group: 'audio',
				name: String(ref.name || itemByHash(hash)?.name || 'sample'),
				kind: ref.kind || 'audio',
				hash,
				itemId: itemByHash(hash)?.id ?? null,
				derived: false
			});
		}
	}
	for (const node of allNodes()) { // H1: sound/script nodes live in any graph
		if (node.type === 'sound' && node.data?.hash && !seenAudio.has(node.data.hash)) {
			seenAudio.add(node.data.hash);
			out.push({
				id: 'audio:' + node.data.hash,
				group: 'audio',
				name: node.data.file || 'sound',
				kind: 'audio',
				hash: node.data.hash,
				itemId: itemByHash(node.data.hash)?.id ?? null,
				derived: false
			});
		}
		// 34 R3: a behaviour node's file is a .js asset of the scene the same way
		if ((node.type === 'script' || node.type === 'behaviour') && node.data?.code?.trim()) {
			const file = node.data.src?.kind === 'asset' && node.data.src.hash ? node.data.src : null;
			if (file && seenFiles.has(file.hash)) continue;
			if (file) seenFiles.add(file.hash);
			out.push({
				id: 'config:script:' + node.id,
				group: 'config',
				name: file ? String(file.name) : (node.data.name || node.type + '-' + String(node.id).slice(0, 5)) + '.js',
				kind: 'text',
				nodeId: node.id,
				derived: true
			});
		}
	}
	// A6: the scene MUSIC track is scene data referencing an Explorer content hash,
	// exactly like a sound node's — it was missing here, so a .tpscene carried the
	// hash in session.json with no bytes in assets/ and a loaded scene stayed silent
	// until some peer happened to have the file.
	const musicHash = get(music).hash;
	if (musicHash && !seenAudio.has(musicHash)) {
		seenAudio.add(musicHash);
		out.push({
			id: 'audio:' + musicHash,
			group: 'audio',
			name: get(music).name || 'music',
			kind: 'audio',
			hash: musicHash,
			itemId: itemByHash(musicHash)?.id ?? null,
			derived: false
		});
	}
	get(objectsGroup)?.traverse?.((/** @type {any} */ object) => {
		// world sounds: a thing with a step and hit sound of its own
		const own = ownSoundOf(object.userData?.surface);
		if (own && !seenAudio.has(own)) {
			seenAudio.add(own);
			const item = itemByHash(own);
			out.push({ id: 'audio:' + own, group: 'audio', name: String(object.userData.surface.sound.name || item?.name || 'sound').slice(0, 120), kind: 'audio', hash: own, itemId: item?.id ?? null, derived: false });
		}
		// UV2: one entry per TEXTURED SLOT. A multi-material mesh (imported
		// .obj/.mtl, a merged mesh) used to be skipped entirely, so its textures
		// were missing from the manifest and from a .tpscene export. Slot 0 keeps
		// the old id so nothing that stored one has to change.
		if (!object.material) return;
		const materials = Array.isArray(object.material) ? object.material : [object.material];
		materials.forEach((/** @type {any} */ material, /** @type {number} */ slot) => {
			const dataUrl = mapPreviewUrl(material);
			if (!dataUrl) return;
			out.push({
				id: 'tex:' + object.uuid + (slot ? ':' + slot : ''),
				group: 'textures',
				name:
					(object.name || object.type) +
					(materials.length > 1 ? '-' + (material.name || 'slot' + slot) : '') +
					'.texture',
				kind: 'image',
				uuid: object.uuid,
				...(slot ? { slot } : {}),
				dataUrl,
				derived: true
			});
		});
	});
	sceneAssets.set(out);
}

let started = false;
function schedule() {
	clearTimeout(timer);
	timer = setTimeout(compute, 400);
}

export function startSceneAssets() {
	if (started || typeof window === 'undefined') return;
	started = true;
	// a cleared scene uses nothing: the list goes with it, not 400 ms later (what loads next is listed as usual)
	sceneClearHandlers.push(() => {
		sceneAssets.set([]);
		schedule();
	});
	flowGraphs.subscribe(schedule); // H1: any graph document change
	objectsGroup.subscribe(schedule);
	music.subscribe(schedule); // A6: the shared track is a scene asset too
	// texture changes mutate materials without an objectsGroup identity change
	// in some paths — a slow safety tick keeps the view honest
	setInterval(schedule, 5000);
}

/** SDK surface (108.3): what the shared scene currently uses */
export function sceneAssetList() {
	return get(sceneAssets).map((entry) => ({
		group: entry.group,
		name: entry.name,
		kind: entry.kind,
		hash: entry.hash ?? null
	}));
}
