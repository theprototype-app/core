// Roadmap 85b lane 85-world — FURNISH A WORLD: the agent / assistant tools for assets, terrain, scatter, water,
// particles and sound (W1-W6, W5b, W7, L7). The connector lists them as two families (tools/agent/src/catalog.js):
//
//   assets  {search, place, prefab}         search_assets / place_asset / prefab
//   effects {particles, scatter, terrain, water, sound, music}
//                                           create_particles / scatter / terrain / water / place_sound / set_music
//
// Every write is a path a person's edit already takes — the Asset Browser's drop (explorerDrop.placeFromGhost), the
// Effects / Water menus' mutators (particleActions, waterActions), the Inspector's terrain writes (set_geometry's
// geometry message, the sculpt brush + one meshgeo snapshot, terrainPaint's layers / splat / scatter sets), the
// node editor's flow-node path for a sound, sceneMusic for the track — so peers, the viewer gate and the A8 log
// behave as for the panels, and ONE undo takes a call back (the caller's history batch). Everything heavy loads on
// first use: this module is reached from tools.js by a dynamic import.
import { get } from 'svelte/store';
import { refProblem } from './objectRefScene.js';
import * as THREE from 'three';
import { objectsGroup, pokeScene } from '../../stores/sceneStore.js';
import { peers, showToast } from '../../stores/appStore.js';
import { recordEntry, registerHistoryKind } from '$lib/history';
import { lockSkip } from './lockNote.js';
import { sessionNow } from '$lib/sessionClock';
import {
	TEXTURE_PATTERNS,
	patternCanvas,
	ASSET_KINDS,
	queryWords,
	scoreAsset,
	parseAssetId,
	parseSculptOps,
	scatterSetOf,
	sniffAudio,
	AUDIO_MAX_BYTES,
	SOUND_TRIGGERS,
	packSoundRows,
	parsePackSoundId,
	heightSplat,
	placementPoints
} from './worldToolsCore.js';
import { PARTICLE_PRESETS, PARTICLE_DEFAULTS, particlePreset } from '$lib/particlePresets';

/** the tool names this module answers */
export const WORLD_TOOL_NAMES = ['search_assets', 'place_asset', 'prefab', 'create_particles', 'scatter', 'terrain', 'water', 'place_sound', 'set_music'];
/** the ones that only read */
export const WORLD_READ_TOOLS = ['search_assets'];

const MAX_RESULTS = 40;
const MAX_PLACE = 50;
const MAX_COORD = 1e5;

/** @param {number} n */
const r3 = (n) => Math.round(n * 1000) / 1000;
/** @param {string} uuid @returns {any} */
const objectOf = (uuid) => /** @type {any} */ (get(objectsGroup))?.getObjectByProperty?.('uuid', uuid);
/** @param {any} v @returns {number[] | null} */
const vec3 = (v) => (Array.isArray(v) && v.length === 3 && v.every((n) => typeof n === 'number' && Number.isFinite(n) && Math.abs(n) <= MAX_COORD) ? v : null);
/** @param {any} data */
function send(data) {
	/** @type {any} */
	const peer = get(peers);
	peer?.send?.(data);
}

/**
 * @typedef {(spec: any, extraTypes?: string[]) => any} CreateBase create_objects' createOne
 */

/** an object made by a tool that must be scenery (an emitter marker, a sound holder): no physics body, no shadow.
 * The Effects menu's own steps, each recorded so the call's ONE undo takes them back with the create. @param {any} object */
function makeScenery(object) {
	const before = object.userData.physics ? { ...object.userData.physics } : null;
	if (before) {
		delete object.userData.physics;
		recordEntry({ kind: 'props', uuid: object.uuid, before: { physics: before }, after: { physics: null } });
		send({ type: 'objectParameters', parameter: 'physics', uuid: object.uuid, physics: null });
	}
	if (object.isMesh) {
		object.castShadow = false;
		object.userData.shadow = false;
		send({ type: 'objectParameters', parameter: 'castShadow', uuid: object.uuid, castShadow: false });
	}
}

// ---------------------------------------------------------------- L7 procedural textures

/**
 * A procedural texture by name → a library image (add_image's canvas path: drawn, encoded, hashed, shared as the
 * person's setting allows), once per call however many slots name it. @param {any} pattern @param {Map<string, any>} [seen]
 * @returns {Promise<{hash: string, name: string} | {error: string}>}
 */
export async function patternImage(pattern, seen = new Map()) {
	const made = patternCanvas(pattern);
	if ('error' in made) return made;
	const key = JSON.stringify(made.canvas);
	if (seen.has(key)) return seen.get(key);
	const { addImageTool } = await import('./imageTool.js');
	const done = /** @type {any} */ (await addImageTool({ canvas: made.canvas, name: 'pattern ' + made.name, source: 'procedural ' + made.name }));
	const out = done.error ? { error: 'pattern ' + made.name + ': ' + done.error } : { hash: String(done.hash), name: String(done.name) };
	seen.set(key, out);
	return out;
}

/** set_material's map names -> the material's map keys (105-noise: the noise defaults are per row) */
const MAP_ROW_KEYS = { albedo: 'map', normal: 'normalMap', roughness: 'roughnessMap', metalness: 'metalnessMap', emissive: 'emissiveMap', ao: 'aoMap' };

/**
 * 105-noise: a generated noise texture → a library image (the same add_image path as a pattern: encoded, hashed,
 * shared as the person's setting allows), once per call per identical spec. `slot` = set_material's map name (albedo, normal, …).
 * @param {any} spec @param {string} slot @param {Map<string, any>} [seen]
 * @returns {Promise<{hash: string, name: string, wrote: any} | {error: string}>}
 */
export async function noiseImage(spec, slot, seen = new Map()) {
	const { parseNoiseSpec } = await import('$lib/image/noiseCore.js');
	const key = /** @type {Record<string, string>} */ (MAP_ROW_KEYS)[slot] ?? 'map';
	const parsed = parseNoiseSpec(spec, key);
	if ('error' in parsed) return parsed;
	const memo = JSON.stringify(parsed);
	if (seen.has(memo)) return seen.get(memo);
	const [{ renderNoise }, { encodeImage }, { addImageTool }, { toBase64 }] = await Promise.all([
		import('$lib/image/noiseRun'),
		import('$lib/image/imageEditor'),
		import('./imageTool.js'),
		import('../chat/attachCore.js')
	]);
	const o = parsed.options;
	const raster = await renderNoise(o, { width: parsed.size, height: parsed.size });
	const blob = await encodeImage(raster, { type: 'image/png' });
	const name = 'noise ' + o.kind + (o.output === 'normal' ? ' normal' : '');
	const done = /** @type {any} */ (await addImageTool({ data: toBase64(new Uint8Array(await blob.arrayBuffer())), name, source: 'procedural noise ' + o.kind }));
	const wrote = {
		map: slot,
		kind: o.kind,
		output: o.output,
		scale: o.scale,
		octaves: o.octaves,
		roughness: o.roughness,
		seed: o.seed,
		tileable: o.tileable,
		size: parsed.size,
		...(o.output === 'normal' ? { strength: o.strength } : { colors: o.colors }),
		...(o.contrast ? { contrast: o.contrast } : {}),
		...(o.invert ? { invert: true } : {})
	};
	const out = done.error ? { error: 'noise: ' + done.error } : { hash: String(done.hash), name: String(done.name), wrote: { ...wrote, hash: String(done.hash) } };
	seen.set(memo, out);
	return out;
}

/**
 * set_material's `pattern` (L7) and `maps.<slot>: {pattern}` → library hashes, before the look tool reads the call.
 * `pattern` alone is the albedo; `patternScale` tiles it (the caller runs set_uv with `tiling`).
 * 105-noise: `noise` (the albedo) and `maps.<slot>: {noise}` the same way, generated noise instead of a named
 * pattern; `noise` lists what was written (kind, scale, octaves, seed, size, hash per map) for the answer.
 * @param {any} args
 * @returns {Promise<{args: any, patterns?: string[], noise?: any[], tiling?: number[]} | {error: string}>}
 */
export async function resolvePatterns(args) {
	const hasTop = args?.pattern !== undefined;
	const hasNoise = args?.noise !== undefined;
	const maps = args?.maps && typeof args.maps === 'object' && !Array.isArray(args.maps) ? args.maps : null;
	const isObj = (/** @type {any} */ v) => v && typeof v === 'object' && !Array.isArray(v);
	const inMaps = maps ? Object.entries(maps).filter(([, v]) => isObj(v) && v.pattern !== undefined) : [];
	const noiseMaps = maps ? Object.entries(maps).filter(([, v]) => isObj(v) && v.noise !== undefined) : [];
	if (!hasTop && !hasNoise && !inMaps.length && !noiseMaps.length) return { args };
	const seen = new Map();
	const next = { ...args, maps: { ...(maps ?? {}) } };
	/** @type {string[]} */
	const patterns = [];
	/** @type {any[]} */
	const noise = [];
	if (hasTop && hasNoise) return { error: 'give pattern or noise, not both' };
	if (hasTop) {
		if (maps?.albedo !== undefined) return { error: 'give pattern or maps.albedo, not both' };
		const got = await patternImage(args.pattern, seen);
		if ('error' in got) return got;
		next.maps.albedo = got.hash;
		patterns.push(typeof args.pattern === 'string' ? args.pattern : String(args.pattern?.name ?? ''));
		delete next.pattern;
	}
	if (hasNoise) {
		if (maps?.albedo !== undefined) return { error: 'give noise or maps.albedo, not both' };
		const got = await noiseImage(args.noise, 'albedo', seen);
		if ('error' in got) return got;
		next.maps.albedo = got.hash;
		noise.push(got.wrote);
		delete next.noise;
	}
	for (const [slot, v] of inMaps) {
		if (/** @type {any} */ (v).noise !== undefined) return { error: 'maps.' + slot + ': pattern or noise, not both' };
		const got = await patternImage(/** @type {any} */ (v).pattern, seen);
		if ('error' in got) return { error: 'maps.' + slot + ': ' + got.error };
		next.maps[slot] = got.hash;
		patterns.push(String(/** @type {any} */ (v).pattern?.name ?? /** @type {any} */ (v).pattern));
	}
	for (const [slot, v] of noiseMaps) {
		if (!(slot in MAP_ROW_KEYS)) return { error: 'maps.' + slot + ': not a map (' + Object.keys(MAP_ROW_KEYS).join(', ') + ')' };
		const got = await noiseImage(/** @type {any} */ (v).noise, slot, seen);
		if ('error' in got) return { error: 'maps.' + slot + '.' + got.error };
		next.maps[slot] = got.hash;
		noise.push(got.wrote);
	}
	const extra = noise.length ? { noise } : {};
	if (args.patternScale !== undefined) {
		const s = args.patternScale;
		if (typeof s !== 'number' || !(s > 0) || s > 1000) return { error: 'patternScale: how many times the pattern repeats across each face, above 0 (e.g. 4)' };
		delete next.patternScale;
		return { args: next, patterns, ...extra, tiling: [s, s] };
	}
	return { args: next, patterns, ...extra };
}

// ---------------------------------------------------------------- W1 search_assets

/** library rows @param {string[]} kinds */
async function libraryRows(kinds) {
	const ex = await import('$lib/explorer');
	const kindOf = (/** @type {any} */ it) => (it.kind === 'object' ? 'model' : it.kind === 'audio' ? 'sound' : it.kind === 'image' ? 'image' : it.kind === 'hdri' || /\.(hdr|exr)$/i.test(it.name) ? 'hdri' : '');
	return /** @type {any[]} */ (get(ex.explorerItems))
		.map((it) => ({ it, kind: kindOf(it) }))
		.filter((r) => r.kind && kinds.includes(r.kind))
		.map(({ it, kind }) => ({
			id: 'lib:' + it.hash,
			name: String(it.name),
			kind,
			source: 'library',
			licence: String(it.licence ?? it.license ?? '') || 'your library',
			bytes: Number(it.size) || undefined,
			tags: [...(Array.isArray(it.tags) ? it.tags : []), String(it.source ?? '')]
		}));
}

/** a zip pack's manifest.json, read once per session (a few KB) @type {Map<string, Promise<any>>} */
const packManifests = new Map();

/** @param {any} pack @returns {Promise<any>} */
function packManifest(pack) {
	const url = String(pack.base) + '/manifest.json';
	let got = packManifests.get(url);
	if (!got) {
		got = (async () => {
			const { fetchIndex } = await import('$lib/contentBase');
			const res = await fetchIndex(url);
			if (!res.ok) throw new Error(String(res.status));
			return res.json();
		})();
		got.catch(() => packManifests.delete(url));
		packManifests.set(url, got);
	}
	return got;
}

/**
 * pack rows: models from a list pack, and (mcp-diorama2 24a) the SOUNDS of a zip pack from its manifest — an id
 * `pack:<name>/<file>` that place_sound / set_music copy into the library on first use. An INSTALLED pack's items
 * are library items and list there. @param {string[]} kinds @param {string[]} notes
 */
async function packRows(kinds, notes) {
	const wantModels = kinds.includes('model');
	const wantSounds = kinds.includes('sound');
	if (!wantModels && !wantSounds) return [];
	const pk = await import('$lib/packs');
	if (!(/** @type {any[]} */ (get(pk.packs)).length)) await pk.loadPacks();
	/** @type {any[]} */
	const rows = [];
	for (const pack of /** @type {any[]} */ (get(pk.packs))) {
		if (pack.source === 'imported') continue; // its items ARE library items, listed there
		if (wantSounds && pack.zip && pack.base) {
			try {
				rows.push(...packSoundRows(await packManifest(pack), pack));
			} catch {
				notes.push('the sounds of the pack "' + pack.title + '" could not be read');
			}
		}
		if (!wantModels || !pack.listUrl) continue;
		let items = [];
		try {
			items = await pk.listPackItems(pack);
		} catch {
			notes.push('the pack "' + pack.title + '" could not be read');
			continue;
		}
		for (const it of items)
			rows.push({
				id: 'pack:' + pack.name + '/' + it.name,
				name: String(it.label || it.name),
				kind: 'model',
				source: 'pack ' + pack.title,
				licence: pack.license || 'see the pack',
				bytes: it.dims?.bytes || undefined,
				size: Array.isArray(it.dims?.size) ? it.dims.size.map(r3) : undefined,
				tags: [it.name, pack.name, pack.title, ...(it.behavior ? ['functional', String(it.behavior.kind ?? '')] : [])]
			});
	}
	return rows;
}

/** prefab rows @param {string[]} kinds */
async function prefabRows(kinds) {
	if (!kinds.includes('prefab')) return [];
	const pf = await import('$lib/prefabs');
	await pf.loadPrefabs();
	return /** @type {any[]} */ (get(pf.prefabs)).map((p) => ({ id: 'prefab:' + p.id, name: String(p.name), kind: 'prefab', source: 'your prefabs', licence: 'your library', tags: Array.isArray(p.tags) ? p.tags : [] }));
}

/** CC0 rows: Poly Haven's materials and HDRIs (ambientCG is searched by name when set_material {cc0} asks) @param {string[]} kinds @param {string[]} notes */
async function cc0Rows(kinds, notes) {
	/** @type {('textures' | 'hdris')[]} */
	const want = [...(kinds.includes('material') ? /** @type {const} */ (['textures']) : []), ...(kinds.includes('hdri') ? /** @type {const} */ (['hdris']) : [])];
	if (!want.length) return [];
	const fetchers = await import('$lib/cc0/cc0Fetch.js');
	const core = await import('$lib/cc0/cc0Core.js');
	/** @type {any[]} */
	const rows = [];
	for (const t of want) {
		try {
			for (const r of core.normalizePolyHaven((await fetchers.phList(t)).data, t))
				rows.push({
					id: 'cc0:polyhaven/' + r.id,
					name: r.name,
					kind: t === 'hdris' ? 'hdri' : 'material',
					source: 'Poly Haven',
					licence: 'CC0',
					tags: [r.id, ...r.categories, ...r.tags],
					popularity: r.popularity
				});
		} catch {
			notes.push('Poly Haven could not be reached for ' + (t === 'hdris' ? 'HDRIs' : 'materials'));
		}
	}
	return rows;
}

/**
 * what a search row is FOR, as the call that uses it (mcp-diorama2 item 15: no lane names like "(85-scene)")
 * @param {{kind: string, name?: string}} row
 */
export function assetUse(row) {
	if (row.kind === 'model' || row.kind === 'prefab') return "assets {action: 'place', place: {asset: id, position}}";
	if (row.kind === 'material') return 'set_look {action: \'material\', material: {objects, cc0: "' + row.name + '"}}';
	if (row.kind === 'sound') return "effects {action: 'sound', sound: {asset: id, position}} or effects {action: 'music', music: {asset: id}}";
	if (row.kind === 'image') return 'a texture: set_look material maps {albedo: hash}';
	return "a sky / environment light: set_look {action: 'sky', sky: {hdri: id}}";
}

/** @param {any} args */
async function searchAssetsTool(args) {
	const words = queryWords(args.query);
	let kinds = ASSET_KINDS.slice();
	if (args.kinds !== undefined || args.kind !== undefined) {
		const raw = args.kinds ?? [args.kind];
		if (!Array.isArray(raw) || !raw.length || !raw.every((k) => ASSET_KINDS.includes(k))) return { error: 'kinds: some of ' + ASSET_KINDS.join(', ') };
		kinds = raw;
	}
	const sources = args.sources ?? ['library', 'packs', 'prefabs', 'cc0'];
	if (!Array.isArray(sources) || !sources.every((s) => ['library', 'packs', 'prefabs', 'cc0'].includes(s))) return { error: 'sources: some of library, packs, prefabs, cc0' };
	const limit = Math.min(MAX_RESULTS, Math.max(1, Number.isInteger(args.limit) ? args.limit : 12));
	/** @type {string[]} */
	const notes = [];
	const all = [
		...(sources.includes('library') ? await libraryRows(kinds) : []),
		...(sources.includes('prefabs') ? await prefabRows(kinds) : []),
		...(sources.includes('packs') ? await packRows(kinds, notes) : []),
		...(sources.includes('cc0') ? await cc0Rows(kinds, notes) : [])
	];
	const ranked = all
		.map((row, i) => ({ row, i, score: scoreAsset(row, words) }))
		.filter((r) => r.score > 0)
		.sort((a, b) => b.score - a.score || (b.row.popularity ?? 0) - (a.row.popularity ?? 0) || a.i - b.i);
	const results = ranked.slice(0, limit).map(({ row }) => {
		const { tags: _t, popularity: _p, ...out } = row;
		out.use = assetUse(row);
		return out;
	});
	return { query: words.join(' '), found: ranked.length, results, ...(notes.length ? { notes } : {}) };
}

// ---------------------------------------------------------------- W1 place_asset

/**
 * An asset id → the Asset Browser's drop payload + its size when known.
 * @param {any} id @returns {Promise<{payload: any, dims: any, name: string} | {error: string}>}
 */
async function payloadOf(id) {
	const ref = parseAssetId(id);
	if ('error' in ref) return ref;
	if (ref.source === 'lib') {
		const ex = await import('$lib/explorer');
		const item = ex.itemByHash(ref.ref);
		if (!item) return { error: 'asset: nothing in the library has that hash' };
		if (item.kind !== 'object') return { error: 'asset: "' + item.name + '" is a ' + item.kind + ', not a model — ' + (item.kind === 'audio' ? "use effects {action: 'sound'}" : item.kind === 'image' ? 'use it as a texture (set_look material)' : 'it cannot be placed') };
		return { payload: { id: item.id, name: item.name }, dims: null, name: String(item.name).replace(/\.\w+$/, '') };
	}
	if (ref.source === 'prefab') {
		const pf = await import('$lib/prefabs');
		await pf.loadPrefabs();
		const p = pf.prefabById(ref.ref) ?? /** @type {any[]} */ (get(pf.prefabs)).find((e) => String(e.name).toLowerCase() === ref.ref.toLowerCase());
		if (!p) return { error: 'asset: no prefab with that id or name (search_assets kinds: ["prefab"])' };
		return { payload: { prefabId: p.id }, dims: null, name: String(p.name) };
	}
	if (ref.source === 'pack') {
		const pk = await import('$lib/packs');
		if (!(/** @type {any[]} */ (get(pk.packs)).length)) await pk.loadPacks();
		const pack = pk.packByName(ref.ref);
		if (!pack) return { error: 'asset: no pack called "' + ref.ref.slice(0, 40) + '"' };
		const items = await pk.listPackItems(pack);
		const it = items.find((/** @type {any} */ i) => i.name === ref.item);
		if (!it?.glbUrl) return { error: 'asset: the pack "' + pack.title + '" has no item "' + String(ref.item).slice(0, 40) + '"' };
		return { payload: { url: it.glbUrl, name: it.name, packName: pack.name, lods: it.lods, behavior: it.behavior ?? null }, dims: it.dims ?? null, name: String(it.label || it.name) };
	}
	return { error: 'asset: a CC0 ' + (String(ref.item ?? '').length ? 'material or HDRI' : 'asset') + ' is not placed as an object — a material goes on objects with set_look {action: "material", material: {cc0: name}}' };
}

/** @param {any} args */
async function placeAssetTool(args) {
	const got = await payloadOf(args.asset ?? args.id);
	if ('error' in got) return got;
	const at = args.position === undefined ? [0, 0, 0] : vec3(args.position);
	if (!at) return { error: 'position: [x, y, z] metres (world)' };
	const count = args.count ?? 1;
	if (!Number.isInteger(count) || count < 1 || count > MAX_PLACE) return { error: 'count: 1-' + MAX_PLACE };
	const spacing = args.spacing ?? 2;
	if (typeof spacing !== 'number' || !Number.isFinite(spacing) || spacing < 0 || spacing > 100) return { error: 'spacing: metres between copies (0-100)' };
	const yaw = args.yaw ?? 0;
	if (typeof yaw !== 'number' || !Number.isFinite(yaw)) return { error: 'yaw: radians about the up axis' };
	const scale = args.scale;
	if (scale !== undefined && !(typeof scale === 'number' && scale > 0 && scale <= 100)) return { error: 'scale: a factor above 0 (at most 100)' };
	const quaternion = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw).toArray();
	const { placeFromGhost } = await import('$lib/explorerDrop');
	/** @type {any[]} */
	const created = [];
	// one item per placeFromGhost: a many-item placement opens a history batch of its own, which would end the call's
	for (const position of placementPoints(at, count, spacing, yaw)) {
		const uuids = await placeFromGhost([{ payload: got.payload, dims: got.dims }], [{ position, quaternion }]);
		for (const uuid of uuids) {
			const o = objectOf(uuid);
			if (o && scale !== undefined) {
				// the transform path create_objects / update_objects take (a move + one transform entry)
				const { applyAiTransform } = await import('./tools.js');
				applyAiTransform(o, { scale: [o.scale.x * scale, o.scale.y * scale, o.scale.z * scale] });
			}
			if (args.name && o) {
				const { renameObject } = await import('$lib/objectActions');
				renameObject(uuid, count > 1 ? args.name + ' ' + (created.length + 1) : String(args.name).slice(0, 120));
			}
			created.push({ uuid, name: o?.name ?? got.name, position: position.map(r3) });
		}
	}
	if (!created.length) return { error: 'the asset could not be placed (a pack item needs the network; the library file may be unreadable)' };
	pokeScene();
	return { created, asset: String(args.asset ?? args.id), note: 'Placed the way a drag from the Asset Browser places it; one undo step.' };
}

// ---------------------------------------------------------------- W7 prefab

/** @param {any} args */
async function prefabTool(args) {
	const mode = args.mode ?? (args.objects ? 'save' : 'place');
	if (mode === 'save') {
		const uuids = Array.isArray(args.objects) ? [...new Set(args.objects)] : [];
		if (!uuids.length || uuids.length > 200 || !uuids.every((u) => typeof u === 'string' && objectOf(u))) return { error: 'objects: 1-200 uuids of objects in the scene (list_scene)' };
		const pf = await import('$lib/prefabs');
		await pf.loadPrefabs();
		const entry = /** @type {any} */ (await pf.savePrefabSelection(uuids, typeof args.name === 'string' ? args.name.slice(0, 80) : undefined));
		if (!entry) return { error: 'the prefab could not be saved (over 5 MB?)' };
		// 108 C1: one rigged character keeps its rig (the file in the Library by hash) and its clips, pose and states
		const rig = entry.rig ? { rig: 'kept: every copy is the rigged character with its clips, pose and states (its file is in the Library)' } : {};
		return { saved: { id: 'prefab:' + entry.id, name: entry.name, ...rig }, note: 'Kept in this person\'s prefab library (not a scene change). Place copies with mode "place".' };
	}
	if (mode === 'place') {
		const id = typeof args.prefab === 'string' ? (args.prefab.startsWith('prefab:') ? args.prefab : 'prefab:' + args.prefab) : '';
		if (!id) return { error: 'prefab: the id (prefab:…) or name of a saved prefab' };
		const out = await placeAssetTool({ ...args, asset: id });
		// 108 C1: a character prefab's rig is parsed after the copy lands; answer once it holds it, inside this call's step
		await (await import('$lib/prefabs')).prefabRigsSettled();
		return out;
	}
	// 107b F1: the prefab library's own writers (prefabLibrary.js / prefabs.js / prefabLinks.js), as the Explorer's
	// Prefabs view uses them. The library is the person's, local: tags, folders and names never reach the scene or
	// the session; only an instance update is a scene edit (one undo step, replicated per instance).
	if (['list', 'tags', 'move', 'rename', 'update'].includes(mode)) return prefabLibraryTool(mode, args);
	return { error: 'mode: save (objects → a prefab), place (copies of one), list, tags, move, rename or update' };
}

/** a prefab by id (prefab:… or bare) or name @param {any} pf @param {any} ref */
function prefabOf(pf, ref) {
	const s = String(ref ?? '').trim();
	if (!s) return null;
	const id = s.startsWith('prefab:') ? s.slice(7) : s;
	return pf.prefabById(id) ?? /** @type {any[]} */ (get(pf.prefabs)).find((e) => String(e.name).toLowerCase() === s.toLowerCase()) ?? null;
}

/** a prefab as the answers give it @param {any} p @param {any} links */
const prefabRow = (p, links) => ({ id: 'prefab:' + p.id, name: String(p.name), folder: p.folder ? String(p.folder) : '', tags: Array.isArray(p.tags) ? p.tags : [], instances: links.prefabInstances(p.id).length });

/** @param {string} mode @param {any} args */
async function prefabLibraryTool(mode, args) {
	// prefabLibrary / prefabs / prefabLinks only: importing prefabLibraryCore here too would split it into a chunk file of
	// its own (the export's file ceiling); the two readings the answers need are written out below
	const [pf, lib, links] = await Promise.all([import('$lib/prefabs'), import('$lib/prefabLibrary'), import('$lib/prefabLinks')]);
	const normTag = (/** @type {any} */ t) => String(t ?? '').trim().toLowerCase();
	await pf.loadPrefabs();
	await lib.loadPrefabFolders();
	const all = /** @type {any[]} */ (get(pf.prefabs));
	if (mode === 'list') {
		/** @type {Set<string>} */
		const folders = new Set();
		for (const f of [...all.map((p) => String(p.folder ?? '')), .../** @type {string[]} */ (get(lib.prefabFolderList))]) {
			const parts = f.split('/').filter(Boolean);
			for (let i = 1; i <= parts.length; i++) folders.add(parts.slice(0, i).join('/'));
		}
		const tags = [...new Set(all.flatMap((p) => (Array.isArray(p.tags) ? p.tags : [])))].sort();
		return { prefabs: all.slice(0, 200).map((p) => prefabRow(p, links)), total: all.length, folders: [...folders].sort(), tags, note: 'The person\'s own prefab library (this device). Place with mode "place".' };
	}
	const many = mode === 'move' && Array.isArray(args.prefabs) ? args.prefabs : [args.prefab];
	/** @type {any[]} */
	const targets = many.map((/** @type {any} */ r) => prefabOf(pf, r));
	if (!targets.length || targets.some((t) => !t)) return { error: 'prefab: the id (prefab:…) or name of a saved prefab (mode "list" shows them)' + (mode === 'move' ? '; prefabs: several' : '') };
	const p = targets[0];
	if (mode === 'rename') {
		const name = String(args.name ?? '').trim().slice(0, 80);
		if (!name) return { error: 'name: the new name' };
		const was = String(p.name);
		await pf.renamePrefab(p.id, name);
		return { renamed: { from: was, to: name }, prefab: 'prefab:' + p.id, undo: { mode: 'rename', prefab: 'prefab:' + p.id, name: was } };
	}
	if (mode === 'tags') {
		const was = Array.isArray(p.tags) ? [...p.tags] : [];
		const list = (/** @type {any} */ v) => (Array.isArray(v) ? v.map(String) : typeof v === 'string' ? [v] : []);
		if (args.tags === undefined && args.addTags === undefined && args.removeTags === undefined) return { error: 'tags: the whole list, or addTags / removeTags' };
		let next = args.tags !== undefined ? list(args.tags) : was;
		next = [...next, ...list(args.addTags)];
		const drop = new Set(list(args.removeTags).map(normTag));
		await lib.setPrefabTags(p.id, next.filter((t) => !drop.has(normTag(t))));
		const now = pf.prefabById(p.id);
		return { prefab: 'prefab:' + p.id, name: String(p.name), tags: now?.tags ?? [], was, undo: { mode: 'tags', prefab: 'prefab:' + p.id, tags: was } };
	}
	if (mode === 'move') {
		if (typeof args.folder !== 'string') return { error: 'folder: the prefab folder, "Kitchen/Chairs" ("" = the top level)' };
		const to = String(args.folder).split('/').map((x) => x.trim()).filter(Boolean).join('/');
		const from = targets.map((t) => ({ prefab: 'prefab:' + t.id, folder: t.folder ? String(t.folder) : '' }));
		await lib.movePrefabsTo(targets.map((t) => t.id), to);
		return { moved: targets.map((t) => String(t.name)), folder: to, from, note: 'A prefab folder is made by putting a prefab in it.' };
	}
	// update: from objects (the card's "Update from selection"), and / or its instances in the scene ("Update all")
	const { isViewer } = await import('$lib/objectPermissions');
	const how = args.instances === undefined || args.instances === null ? null : String(args.instances);
	if (how !== null && how !== 'update' && how !== 'reset') return { error: 'instances: "update" (keep their overrides) or "reset" (overrides dropped)' };
	const uuids = Array.isArray(args.objects) ? [...new Set(args.objects.map(String))] : [];
	if (!uuids.length && !how) return { error: 'update: objects (re-save the prefab from them) and / or instances: "update" | "reset" (bring its copies in the scene up to date)' };
	if (uuids.length && (uuids.length > 200 || !uuids.every((u) => objectOf(u)))) return { error: 'objects: 1-200 uuids of objects in the scene (list_scene)' };
	if (how && isViewer()) return { error: 'View only: the host gave the person view access, so the scene\'s copies cannot be updated from here', refused: true };
	/** @type {any} */
	const out = { prefab: 'prefab:' + p.id, name: String(p.name) };
	/** @type {any} */
	let fallback = null;
	if (uuids.length) {
		const before = pf.prefabSnapshot(p.id);
		const next = await pf.updatePrefab(p.id, uuids, { toast: false });
		if (!next) return { error: 'the prefab could not be updated from those objects (over 5 MB?)' };
		fallback = before ? { element: before.element, graphs: before.graphs } : null;
		// the instances it was made FROM are the new revision: re-linked quietly, as the Explorer does
		const sources = links.prefabInstances(p.id).filter((o) => uuids.includes(o.uuid)).map((o) => o.uuid);
		if (sources.length) await links.updateInstances(p.id, { uuids: sources, fallback, quiet: true });
		showToast('Updated "' + p.name + '" from ' + uuids.length + ' object' + (uuids.length === 1 ? '' : 's'), before ? [{ label: 'Undo', action: () => void pf.restorePrefabBytes(before) }] : undefined);
		out.updatedFrom = uuids.length;
		out.undoOnScreen = 'The person has an Undo on their screen for the prefab itself (a library edit, not in undo_last).';
	}
	const others = links.prefabInstances(p.id).filter((o) => !uuids.includes(o.uuid)).map((o) => o.uuid);
	if (how) {
		const r = others.length ? await links.updateInstances(p.id, { uuids: others, fallback, reset: how === 'reset', quiet: true }) : { updated: 0, overrides: 0, total: 0 };
		out.instances = { updated: r.updated, ...(r.overrides ? { overridesKept: r.overrides } : {}), reset: how === 'reset' };
		if (r.updated) out.note = 'The copies in the scene changed for everyone: one undo step (undo_last).';
	} else if (others.length) out.otherInstances = others.length + ' other cop' + (others.length === 1 ? 'y' : 'ies') + ' in the scene still show the old version: mode "update" with instances: "update" brings them along';
	return out;
}

// ---------------------------------------------------------------- W5 particles

/** the fields an override may set, with their kinds */
const PARTICLE_ENUMS = /** @type {Record<string, string[]>} */ ({
	mode: ['continuous', 'burst'],
	shape: ['cone', 'sphere', 'disc', 'box'],
	colorMode: ['life', 'particle'],
	sprite: ['dot', 'streak', 'puff', 'star', 'square'],
	blending: ['additive', 'normal'],
	space: ['local', 'world'],
	aim: ['emitter', 'world'],
	render: ['points', 'stretch', 'trails', 'ribbon'],
	ground: ['splash', 'settle']
});

/** @param {any} o @returns {{patch: any} | {error: string}} */
function particleOverrides(o) {
	if (o === undefined) return { patch: {} };
	if (!o || typeof o !== 'object' || Array.isArray(o)) return { error: 'overrides: {count, lifetime, colorStart, …}' };
	/** @type {any} */
	const patch = {};
	for (const [k, v] of Object.entries(o)) {
		if (!(k in PARTICLE_DEFAULTS) && !['area', 'wind', 'fall', 'ground'].includes(k)) return { error: 'overrides.' + k + ': not a particle field — ' + Object.keys(PARTICLE_DEFAULTS).join(', ') };
		if (PARTICLE_ENUMS[k]) {
			if (!PARTICLE_ENUMS[k].includes(/** @type {any} */ (v))) return { error: 'overrides.' + k + ': one of ' + PARTICLE_ENUMS[k].join(', ') };
		} else if (k === 'colorStart' || k === 'colorEnd') {
			if (typeof v !== 'string' || !/^#[0-9a-f]{6}$/i.test(v)) return { error: 'overrides.' + k + ': a hex colour like "#ffaa00"' };
		} else if (k === 'offset' || k === 'wind') {
			if (!vec3(v)) return { error: 'overrides.' + k + ': [x, y, z]' };
		} else if (k === 'area') {
			if (!Array.isArray(v) || v.length !== 2 || !v.every((n) => typeof n === 'number' && n > 0 && n <= 500)) return { error: 'overrides.area: [width, depth] metres' };
		} else if (typeof v !== 'number' || !Number.isFinite(v) || Math.abs(v) > 1e4) return { error: 'overrides.' + k + ': a number' };
		if (k === 'count' && (/** @type {number} */ (v) < 1 || /** @type {number} */ (v) > 2000)) return { error: 'overrides.count: 1-2000 particles' };
		patch[k] = v;
	}
	return { patch };
}

/** @param {any} args @param {CreateBase} createBase */
async function createParticlesTool(args, createBase) {
	const pa = await import('$lib/particleActions');
	if (args.remove === true) {
		const object = objectOf(String(args.object ?? ''));
		if (!object) return { error: 'object: the uuid of an object with particles' };
		if (!object.userData.particles) return { error: 'that object has no particles' };
		pa.removeObjectParticles(object.uuid);
		return { updated: [{ uuid: object.uuid, ok: true, removed: true }] };
	}
	const key = args.preset ?? (args.object && objectOf(String(args.object))?.userData?.particles?.preset) ?? 'sparkles';
	const preset = PARTICLE_PRESETS.find((p) => p.key === key || p.name.toLowerCase() === String(key).toLowerCase());
	if (!preset) return { error: 'preset: one of ' + PARTICLE_PRESETS.map((p) => p.key).join(', ') };
	const over = particleOverrides(args.overrides);
	if ('error' in over) return over;
	/** @type {any} */
	let object;
	let made = false;
	if (args.object !== undefined) {
		object = objectOf(String(args.object));
		if (!object) return { error: 'object: ' + refProblem(args.object) };
		const lock = lockSkip(object.uuid, object);
		if (lock) return { error: String(lock) };
	} else {
		const at = args.position === undefined ? [0, 0, 0] : vec3(args.position);
		if (!at) return { error: 'position: [x, y, z] metres' };
		// mcp-diorama2 (21): an EMPTY GROUP carries the emitter — nothing of its own is drawn (the 0.15 m sphere this
		// used to make showed as a ball in the fire); a weather preset hangs at cloud height over the point
		const fall = Number(/** @type {any} */ (preset.config).fall) || 0;
		const r = createBase({ kind: 'group', name: String(args.name ?? preset.name + ' emitter').slice(0, 120), position: [at[0], at[1] + fall, at[2]] });
		if (r.error) return { error: r.error };
		object = objectOf(r.uuid);
		if (!object) return { error: 'the emitter could not be made' };
		makeScenery(object);
		made = true;
	}
	const current = object.userData.particles;
	const keep = !made && current && current.preset === preset.key && args.preset === undefined;
	const config = keep ? { ...PARTICLE_DEFAULTS, ...current, ...over.patch } : { ...particlePreset(preset.key), ...over.patch };
	pa.setObjectParticles(object.uuid, config);
	const row = { uuid: object.uuid, name: object.name, preset: preset.key };
	return made ? { created: [row] } : { updated: [{ ...row, ok: true }] };
}

// ---------------------------------------------------------------- W2 terrain

/** 104 A2: the rim depth a new island gets (m): under the ocean preset's 1.2 m troughs at a surface near 0 */
export const ISLAND_RIM = -2;

const TERRAIN_FIELDS = /** @type {Record<string, string>} */ ({ size: 'size', segments: 'segments', seed: 'seed', height: 'amplitude', amplitude: 'amplitude', detail: 'frequency', frequency: 'frequency', octaves: 'octaves', ridged: 'ridged', warp: 'warp', edges: 'falloff', falloff: 'falloff', offsetX: 'offsetX', offsetZ: 'offsetZ', rim: 'rim' });

/** @param {any} args @param {CreateBase} createBase */
async function terrainTool(args, createBase) {
	if (args.paintBy !== undefined && args.paintBy !== 'height') return { error: 'paintBy: "height" (layer 0 low, the last layer on the peaks)' };
	/** @type {any} */
	const params = {};
	for (const [k, v] of Object.entries(args)) if (TERRAIN_FIELDS[k]) params[TERRAIN_FIELDS[k]] = v;
	/** @type {any} */
	let object;
	let made = false;
	/** @type {string[]} */
	const warnings = [];
	if (args.uuid !== undefined) {
		object = objectOf(String(args.uuid));
		if (!object?.userData?.terrain) return { error: 'uuid: no terrain with that uuid (make one: leave uuid out)' };
		const lock = lockSkip(object.uuid, object);
		if (lock) return { error: String(lock) };
	} else {
		const at = args.position === undefined ? [0, 0, 0] : vec3(args.position);
		if (!at) return { error: 'position: [x, y, z] metres' };
		const size = typeof params.size === 'number' && params.size >= 1 && params.size <= 200 ? params.size : 24;
		const r = createBase({ kind: 'primitive', primitive: 'Terrain', params: [size, 48], name: String(args.name ?? 'Terrain').slice(0, 120), position: at }, ['Terrain']);
		if (r.error) return { error: r.error };
		object = objectOf(r.uuid);
		if (!object) return { error: 'the terrain could not be made' };
		made = true;
		delete params.size;
	}
	const uuid = object.uuid;
	// mcp-diorama2 (22): `height` is the PEAK in metres (the noise's raw scale is `amplitude`): the generator is
	// deterministic, so one probe build at amplitude 1 with the same shape says how tall a unit is
	/** @type {number | undefined} */
	let peak;
	if (args.height !== undefined && args.amplitude === undefined) {
		if (typeof args.height !== 'number' || !(args.height >= 0) || args.height > 100) return { error: 'height: the highest peak in metres (0-100)', ...(made ? { created: [{ uuid, name: object.name }] } : {}) };
		if (args.height === 0) params.amplitude = 0;
		else {
			const { geometryParamsOf } = await import('$lib/geometryEdit');
			const { terrainGeometry } = await import('$lib/customGeometries');
			// 104: geometryParamsOf answers {gtype, params} — the probe used to spread the wrapper, so an existing
			// terrain's own size / seed / edges were left out of the measure
			const probe = terrainGeometry({ ...(geometryParamsOf(object)?.params ?? {}), ...params, amplitude: 1, rim: 0 });
			const ys = probe.attributes.position.array;
			let unit = 0;
			for (let i = 1; i < ys.length; i += 3) unit = Math.max(unit, ys[i]);
			probe.dispose();
			params.amplitude = unit > 1e-6 ? Math.round((args.height / unit) * 1000) / 1000 : args.height;
			if (params.amplitude > 40) {
				warnings.push('this shape cannot reach ' + args.height + ' m (the noise is capped): it peaks at ' + r3(unit * 40) + ' m — use fewer octaves, ridged, or raise ops');
				params.amplitude = 40;
			}
			peak = r3(unit * params.amplitude);
		}
	}
	// 104 A2: an island's rim sinks below 0 so the flat skirt stays under a sea (default troughs reach 1.2 m down).
	// Only a terrain made or turned into an island here gets the default: a saved island keeps its rim at 0.
	if (args.rim !== undefined) {
		if (typeof args.rim !== 'number' || !Number.isFinite(args.rim) || args.rim > 0 || args.rim < -20) return { error: 'rim: how far an island\'s edge sinks, metres from 0 to -20', ...(made ? { created: [{ uuid, name: object.name }] } : {}) };
		if ((params.falloff ?? (await import('$lib/geometryEdit')).geometryParamsOf(object)?.params?.falloff) !== 'island') warnings.push('rim shapes only an island (edges: "island")');
	} else if (params.falloff === 'island') {
		const { geometryParamsOf } = await import('$lib/geometryEdit');
		if (made || geometryParamsOf(object)?.params?.falloff !== 'island') params.rim = ISLAND_RIM;
	}
	if (args.edges !== undefined && params.amplitude === undefined) {
		const { geometryParamsOf } = await import('$lib/geometryEdit');
		if (!(Number(geometryParamsOf(object)?.params?.amplitude) > 0)) warnings.push('edges shape the noise, and this terrain is flat: give height too');
	}
	// 1. the shape (the geometry message + history kind — set_geometry's path), BEFORE any sculpting
	if (Object.keys(params).length) {
		const { geometryTool } = await import('./geometryTools.js');
		const done = /** @type {any} */ (await geometryTool('set_geometry', { updates: [{ uuid, params, ...(args.force ? { force: true } : {}) }] }, createBase));
		const row = done.updated?.[0];
		if (!row?.ok) return { error: 'the terrain shape: ' + (row?.error ?? done.error ?? 'not changed'), ...(made ? { created: [{ uuid, name: object.name }] } : {}) };
		if (row.warnings) warnings.push(...row.warnings);
	}
	// 2. paint layers (the Inspector's one write path), a pattern by name becoming a library texture
	if (args.layers !== undefined) {
		if (!Array.isArray(args.layers) || args.layers.length > 4) return { error: 'layers: up to 4 {color, texture (a library hash or a pattern name), tiling}' };
		const tp = await import('$lib/terrainPaint');
		const cur = tp.layersOf(uuid);
		const next = [];
		for (let i = 0; i < 4; i++) {
			const l = args.layers[i];
			if (l == null) {
				next.push(cur[i]);
				continue;
			}
			/** @type {any} */
			const out = { ...cur[i] };
			if (l.color !== undefined) out.color = String(l.color).toLowerCase();
			if (l.tiling !== undefined) out.tiling = l.tiling;
			if (l.texture !== undefined || l.pattern !== undefined) {
				const t = l.pattern ?? l.texture;
				if (t === null || t === '') out.texture = '';
				else if (typeof t === 'string' && /^[0-9a-z_-]{16,128}$/i.test(t)) out.texture = t;
				else {
					const img = await patternImage(t);
					if ('error' in img) return { error: 'layers[' + i + ']: ' + img.error };
					out.texture = img.hash;
				}
			}
			next.push(out);
		}
		tp.setTerrainLayers(uuid, next);
		// mcp-diorama2 (22): layers draw only through a paint map, and an unpainted terrain has none — so a colour set
		// here showed nothing. Give it the plain map (all layer 0) unless paintBy writes one below.
		if (args.paintBy === undefined && !object.userData?.terrainSplat) tp.setSplatResolution(uuid, tp.splatResolutionOf(uuid));
	}
	// 3. sculpt + paint ops: the brush the Sculpt toolbar runs, then ONE meshgeo snapshot (+ one splat entry)
	object.geometry?.computeBoundingBox?.();
	const bb = object.geometry?.boundingBox;
	const size = bb ? Math.max(1, bb.max.x - bb.min.x) : 24;
	const parsed = parseSculptOps(args.ops, size);
	if ('error' in parsed) return parsed;
	let sculpted = 0;
	let painted = 0;
	/** @type {{y: number, radius: number, at: number[]}[]} */
	const pads = [];
	if (parsed.ops.length) {
		const ts = await import('$lib/terrainSculpt');
		const tp = await import('$lib/terrainPaint');
		const paints = parsed.ops.filter((o) => o.op === 'paint');
		const brushes = parsed.ops.filter((o) => o.op !== 'paint');
		// 104 A3: un-index first, as the Sculpt toolbar does on entry — the snapshot below is a position SOUP, and an
		// indexed list committed as one drew 800 junk triangles (the island vanished; undo restored the same wreck)
		if (brushes.length) ts.unindexForSculpt(object);
		const before = object.geometry.attributes.position.array.slice();
		for (const o of brushes) {
			for (let p = 0; p < o.passes; p++) {
				const dt = o.height ? o.height / (Math.max(0.01, o.strength) * 8) : 1 / 6;
				if (ts.applyBrushAt(uuid, o.x, o.z, o.op, o.radius, o.strength, dt)) sculpted++;
			}
			// 104 A3: a flatten says the height of the pad it made (world metres) so the next build stands on it
			if (o.op === 'flatten') pads.push(padAt(object, o));
		}
		if (sculpted) {
			const after = object.geometry.attributes.position.array;
			const { commitMeshGeoSnapshot } = await import('$lib/faceEdit');
			commitMeshGeoSnapshot(uuid, Array.from(before), Array.from(after));
		}
		if (paints.length) {
			if (!tp.beginPaintStroke(uuid)) return { error: 'this terrain cannot be painted here' };
			for (const o of paints) for (let p = 0; p < o.passes; p++) if (tp.paintStrokeAt(uuid, o.x, o.z, o.layer, o.radius, o.strength, 1 / 6)) painted++;
			// the stroke's ONE commit + undo entry; a paint that touched nothing records nothing
			tp.endPaintStroke();
		}
		pokeScene();
	}
	// 4. mcp-diorama2 (22): paint by height, over the FINAL shape (after any sculpting)
	let paintedBy;
	if (args.paintBy === 'height') {
		const tp = await import('$lib/terrainPaint');
		const { terrainBounds } = await import('$lib/terrainSurface');
		object.geometry.computeBoundingBox();
		const b = terrainBounds(object);
		const res = tp.splatResolutionOf(uuid);
		const n = Array.isArray(args.layers) && args.layers.length >= 2 ? args.layers.length : 4;
		if (b && tp.setTerrainSplat(uuid, heightSplat(object.geometry.attributes.position.array, b, res, n), res)) paintedBy = 'height (' + n + ' layers, low to high)';
		pokeScene();
	}
	if (peak === undefined && args.height !== undefined && args.amplitude === undefined) peak = 0;
	const row = {
		uuid,
		name: object.name,
		...(peak !== undefined ? { peak } : {}),
		...(sculpted ? { sculpted } : {}),
		...(pads.length === 1 ? { pad: pads[0] } : pads.length ? { pads } : {}),
		...(painted ? { painted } : {}),
		...(paintedBy ? { paintedBy } : {}),
		...(warnings.length ? { warnings } : {})
	};
	return made ? { created: [row] } : { updated: [{ ...row, ok: true }] };
}

/**
 * 104 A3: the pad a flatten made — the WORLD height of the terrain at its centre and its radius in metres.
 * @param {any} object @param {{x: number, z: number, radius: number}} o terrain-local op
 */
function padAt(object, o) {
	const pos = object.geometry.attributes.position;
	let best = -1;
	let bestD = Infinity;
	for (let i = 0; i < pos.count; i++) {
		const d = Math.hypot(pos.getX(i) - o.x, pos.getZ(i) - o.z);
		if (d < bestD) {
			bestD = d;
			best = i;
		}
	}
	object.updateWorldMatrix(true, false);
	const p = new THREE.Vector3(o.x, best < 0 ? 0 : pos.getY(best), o.z).applyMatrix4(object.matrixWorld);
	const s = object.getWorldScale(new THREE.Vector3());
	return { y: r3(p.y), radius: r3(o.radius * (Math.abs(s.x) + Math.abs(s.z)) / 2), at: [r3(p.x), r3(p.z)] };
}

// ---------------------------------------------------------------- W3 scatter

/** an asset of scatter → a 51 source @param {any} a @returns {Promise<any | {error: string}>} */
async function scatterSourceOf(a) {
	const { SCATTER_PRIMITIVES } = await import('$lib/terrainScatterCore');
	if (typeof a === 'string' && SCATTER_PRIMITIVES.map((p) => p.toLowerCase()).includes(a.toLowerCase()))
		return { kind: 'primitive', type: SCATTER_PRIMITIVES.find((p) => p.toLowerCase() === a.toLowerCase()) };
	const ref = parseAssetId(a);
	if ('error' in ref) return { error: 'asset: a primitive (' + SCATTER_PRIMITIVES.join(', ') + ') or a model id from search_assets (lib:… or pack:…)' };
	if (ref.source === 'lib') {
		const ex = await import('$lib/explorer');
		const item = ex.itemByHash(ref.ref);
		if (!item || item.kind !== 'object') return { error: 'asset: no model in the library has that hash' };
		return { kind: 'library', hash: item.hash, name: String(item.name) };
	}
	if (ref.source === 'pack') {
		const got = await payloadOf(a);
		if ('error' in got) return got;
		const { packRefFromUrl } = await import('$lib/packRefs');
		const pr = packRefFromUrl(got.payload.url, { pack: got.payload.packName, item: got.payload.name });
		if (!pr) return { error: 'asset: that pack item cannot be scattered' };
		return { kind: 'pack', path: pr.path, pack: pr.pack, item: pr.item };
	}
	return { error: 'asset: a prefab or CC0 asset cannot be scattered — a primitive, a library model or a pack model' };
}

/** copies scatter `source` may make in one call */
const SCATTER_COPIES_MAX = 200;

/**
 * mcp-diorama2: `avoid` uuids → rectangles in the surface's LOCAL x/z (each object's world box, corners taken into
 * the surface's frame), the form the scatter set stores. @param {any} surface @param {any} list
 * @returns {{rects: number[][]} | {error: string}}
 */
function avoidRectsOf(surface, list) {
	if (list === undefined) return { rects: [] };
	const SAY = 'avoid: up to 16 places nothing is scattered on — an object uuid (its footprint: a path, a portal, a house), {uuid, radius} (a circle round it) or {position: [x, y, z], radius} (metres)';
	if (!Array.isArray(list) || list.length > 16) return { error: SAY };
	surface.updateWorldMatrix(true, false);
	const r6 = (/** @type {number} */ n) => Math.round(n * 1e4) / 1e4;
	// metres → the surface's local units (a scaled terrain): the mean of its x and z world scale
	const ws = new THREE.Vector3();
	surface.getWorldScale(ws);
	const unit = Math.max(1e-6, (Math.abs(ws.x) + Math.abs(ws.z)) / 2);
	/** @type {number[][]} */
	const rects = [];
	for (const entry of list) {
		const isObj = entry && typeof entry === 'object' && !Array.isArray(entry);
		// mcp-diorama2 (23): a circle — {uuid, radius} round an object, or {position, radius} round a spot
		if (isObj && entry.radius !== undefined) {
			if (typeof entry.radius !== 'number' || !(entry.radius > 0) || entry.radius > 1000) return { error: 'avoid: radius in metres (above 0)' };
			/** @type {THREE.Vector3} */
			let at;
			if (entry.uuid !== undefined) {
				const o = objectOf(String(entry.uuid));
				if (!o) return { error: 'avoid: ' + refProblem(String(entry.uuid)) };
				o.updateWorldMatrix(true, false);
				at = o.getWorldPosition(new THREE.Vector3());
			} else {
				const p = vec3(entry.position);
				if (!p) return { error: SAY };
				at = new THREE.Vector3(p[0], p[1], p[2]);
			}
			const local = surface.worldToLocal(at);
			rects.push([r6(local.x), r6(local.z), r6(entry.radius / unit)]);
			continue;
		}
		const id = isObj ? entry.uuid : entry;
		if (id === undefined || (isObj && entry.position !== undefined)) return { error: SAY };
		const o = objectOf(String(id));
		if (!o) return { error: 'avoid: ' + refProblem(String(id)) };
		o.updateWorldMatrix(true, true);
		const box = new THREE.Box3().setFromObject(o, true);
		if (box.isEmpty()) box.setFromCenterAndSize(o.getWorldPosition(new THREE.Vector3()), new THREE.Vector3(1, 1, 1));
		let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
		for (let i = 0; i < 8; i++) {
			const p = surface.worldToLocal(new THREE.Vector3(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z));
			minX = Math.min(minX, p.x), maxX = Math.max(maxX, p.x), minZ = Math.min(minZ, p.z), maxZ = Math.max(maxZ, p.z);
		}
		rects.push([r6(minX), r6(minZ), r6(maxX), r6(maxZ)]);
	}
	return { rects };
}

/**
 * mcp-diorama2: scatter {source: uuid} — real copies of a scene object (children, materials, flows: the duplicate
 * path) at the spots the scatter generator picks on `surface` (density / count, scale, rules, spacing, seed, avoid),
 * at the scene root. One undo step with the call; replicated as ordinary duplicates.
 * @param {any} surface @param {any} args @param {number[][]} avoid
 */
async function scatterCopies(surface, args, avoid) {
	const source = objectOf(String(args.source));
	if (!source) return { error: 'source: ' + refProblem(args.source) };
	if (source === surface) return { error: 'source: an object cannot be scattered over itself' };
	const made = scatterSetOf(args, [{ kind: 'primitive', type: 'Box' }]);
	if ('error' in made) return made;
	const seed = args.seed === undefined ? 1 : args.seed;
	if (!Number.isInteger(seed)) return { error: 'seed: a whole number (the same seed puts the copies in the same spots)' };
	const set = { ...made.set, seed: seed >>> 0, gen: { ...made.set.gen, ...(avoid.length ? { avoid } : {}) } };
	const { isMeshHost } = await import('$lib/terrainPaint');
	const { scatterPlacements } = await import('$lib/terrainSurface');
	const meshHost = !surface.userData?.terrain && isMeshHost(surface);
	if (!meshHost && !surface.userData?.terrain) return { error: 'surface: a terrain or a mesh to scatter the copies over' };
	const spots = scatterPlacements(surface, set, meshHost);
	if (!spots.length) return { error: 'the rules left no spot on that surface: loosen slope / height, or avoid less' };
	if (spots.length > SCATTER_COPIES_MAX) return { error: 'that is ' + spots.length + ' copies; source makes at most ' + SCATTER_COPIES_MAX + ' real objects — lower density / count, or scatter a model (asset) for thousands' };
	const { duplicateObject, moveObjectToGroup } = await import('$lib/objectActions');
	const { applyAiTransform } = await import('./tools.js');
	surface.updateWorldMatrix(true, false);
	source.updateWorldMatrix(true, false);
	const srcQ = source.getWorldQuaternion(new THREE.Quaternion());
	const srcS = source.getWorldScale(new THREE.Vector3());
	/** @type {string[]} */
	const uuids = [];
	const base = (source.name || source.type) + ' ';
	spots.forEach((/** @type {any} */ m, /** @type {number} */ i) => {
		const world = new THREE.Matrix4().multiplyMatrices(surface.matrixWorld, m);
		const pos = new THREE.Vector3(), q = new THREE.Quaternion(), sc = new THREE.Vector3();
		world.decompose(pos, q, sc);
		const clone = duplicateObject(source.uuid, { select: false, name: base + (i + 1), at: source.position.toArray() });
		if (!clone) return;
		if (clone.parent !== get(objectsGroup)) moveObjectToGroup(clone.uuid, 'root');
		const rot = new THREE.Euler().setFromQuaternion(q.multiply(srcQ));
		const f = sc.x;
		applyAiTransform(clone, { position: pos.toArray().map(r3), rotation: [rot.x, rot.y, rot.z], scale: [srcS.x * f, srcS.y * f, srcS.z * f] });
		uuids.push(clone.uuid);
	});
	return { created: uuids.map((uuid) => ({ uuid })), uuids, source: source.uuid, copies: uuids.length, seed: set.seed, ...(avoid.length ? { avoided: avoid.length } : {}) };
}

/** @param {any} args */
async function scatterTool(args) {
	const object = objectOf(String(args.surface ?? args.object ?? ''));
	if (!object) return { error: 'surface: the uuid of a terrain or any mesh to scatter on' };
	const lock = lockSkip(object.uuid, object);
	if (lock) return { error: String(lock) };
	const tp = await import('$lib/terrainPaint');
	if (args.remove !== undefined) {
		if (typeof args.remove !== 'string' || !tp.editScatterSet(object.uuid, args.remove, null)) return { error: 'remove: the id of a scatter set on this surface (list_scene shows them)' };
		return { updated: [{ uuid: object.uuid, ok: true, removed: args.remove }] };
	}
	// mcp-diorama2: avoid = objects nothing lands on or in (their footprint on the surface)
	// mcp-diorama2 (23): avoid may sit in rules too (rules.avoid), and both lists add up
	const avoidArg = args.rules?.avoid !== undefined && args.avoid !== undefined ? [...[args.avoid].flat(), ...[args.rules.avoid].flat()] : args.avoid ?? args.rules?.avoid;
	const avoid = avoidRectsOf(object, avoidArg);
	if ('error' in avoid) return avoid;
	if (args.id !== undefined && (typeof args.id !== 'string' || !/^[\w .-]{1,34}$/.test(args.id))) return { error: 'id: a name for the set (letters, digits, space . _ -, up to 34)' };
	// mcp-diorama2: source = an object in the scene, copied (real objects you can edit) to the scatter's spots
	if (args.source !== undefined) return scatterCopies(object, args, avoid.rects);
	const list = args.assets ?? (args.asset !== undefined ? [args.asset] : null);
	if (!Array.isArray(list) || !list.length || list.length > 8) return { error: 'asset: what to scatter (or assets: up to 8, mixed evenly; or source: the uuid of an object in the scene)' };
	/** @type {any[]} */
	const sources = [];
	for (const a of list) {
		const s = await scatterSourceOf(a);
		if (s.error) return s;
		sources.push(s);
	}
	const made = scatterSetOf(args, sources);
	if ('error' in made) return made;
	if (avoid.rects.length) made.set.gen = { ...made.set.gen, avoid: avoid.rects };
	// mcp-diorama2 (23): every asset of one call is ONE set (a weighted mix), under the id you name if you name one
	if (args.id !== undefined) made.set.id = args.id;
	const id = tp.addScatterSet(object.uuid, made.set);
	if (!id) return { error: 'the scatter set was refused (a surface holds up to 8 sets; it must be a terrain or a mesh)' };
	const instances = tp.scatterInstancesOf(object.uuid, id);
	return { updated: [{ uuid: object.uuid, ok: true, set: id, assets: sources.length, instances: Array.isArray(instances) ? instances.length : undefined }] };
}

// ---------------------------------------------------------------- W4 water

const WATER_SHAPES = /** @type {Record<string, {primitive: string, params: number[], shape: string}>} */ ({
	tank: { primitive: 'Box', params: [2, 1.2, 1], shape: 'box' },
	pool: { primitive: 'Box', params: [6, 1.5, 4], shape: 'box' },
	ocean: { primitive: 'Box', params: [80, 2, 80], shape: 'plane' },
	lake: { primitive: 'Box', params: [20, 1, 20], shape: 'plane' },
	round: { primitive: 'Cylinder', params: [1.5, 1.5, 1.2], shape: 'cylinder' }
});

/** a water colour → THREE.Color, or null @param {any} v */
function waterTint(v) {
	if (typeof v !== 'string') return null;
	const t = v.trim().toLowerCase();
	if (/^#?[0-9a-f]{6}$/.test(t)) return new THREE.Color('#' + t.replace(/^#/, ''));
	return /** @type {any} */ (THREE.Color).NAMES?.[t] !== undefined ? new THREE.Color(t) : null;
}

/** @param {any} args @param {CreateBase} createBase */
async function waterTool(args, createBase) {
	const wa = await import('$lib/water/waterActions.js');
	const { WATER_PRESETS } = await import('$lib/water/presets.js');
	if (args.preset !== undefined && !WATER_PRESETS.some((p) => p.key === args.preset)) return { error: 'preset: one of ' + WATER_PRESETS.map((p) => p.key).join(', ') };
	// checked before anything is made: a refused colour must not leave a pond behind
	const tintArg = args.color ?? args.look?.color;
	const tint = tintArg === undefined ? null : waterTint(tintArg);
	if (tintArg !== undefined && !tint) return { error: 'color: "#rrggbb" or a colour name' };
	/** @type {any} */
	let object;
	let made = false;
	if (args.uuid !== undefined) {
		object = objectOf(String(args.uuid));
		if (!object) return { error: 'uuid: ' + refProblem(args.uuid) };
		const lock = lockSkip(object.uuid, object);
		if (lock) return { error: String(lock) };
		if (args.remove === true) {
			if (!object.userData.water) return { error: 'that object is not water' };
			wa.removeObjectWater(object.uuid);
			return { updated: [{ uuid: object.uuid, ok: true, removed: true }] };
		}
		if (!object.userData.water && args.preset === undefined) return { error: 'that object is not water yet: give a preset to make it water' };
	} else {
		const kind = args.kind ?? 'pool';
		const k = WATER_SHAPES[kind];
		if (!k) return { error: 'kind: one of ' + Object.keys(WATER_SHAPES).join(', ') };
		const at = args.position === undefined ? [0, 0, 0] : vec3(args.position);
		if (!at) return { error: 'position: [x, y, z] metres (the bottom centre of the water)' };
		let params = k.params;
		if (args.size !== undefined) {
			const s = args.size;
			if (!Array.isArray(s) || !(s.length === 3 || (kind === 'round' && s.length === 2)) || !s.every((n) => typeof n === 'number' && n > 0 && n <= 2000))
				return { error: 'size: [width, depth (height), length] metres' + (kind === 'round' ? ' — for round [diameter, depth, diameter] (or [radius, depth])' : '') };
			// mcp-diorama2 (18): round takes the box convention [diameter, depth, diameter] (it read [radius, radius,
			// height], so [4, 1, 4] made a pond 8 m across and 4 m deep); [radius, depth] still works
			params = kind === 'round' ? (s.length === 2 ? [s[0], s[0], s[1]] : [(s[0] + s[2]) / 4, (s[0] + s[2]) / 4, s[1]]) : s;
		}
		const h = kind === 'round' ? params[2] : params[1];
		const r = createBase({ kind: 'primitive', primitive: k.primitive, params, name: String(args.name ?? (kind === 'ocean' ? 'Ocean' : kind === 'lake' ? 'Lake' : 'Water')).slice(0, 120), position: [at[0], at[1] + h / 2, at[2]] });
		if (r.error) return { error: r.error };
		object = objectOf(r.uuid);
		if (!object) return { error: 'the water could not be made' };
		// makeWater's steps, each recorded: a STATIC SENSOR body (bodies fall in, buoyancy floats them), no shadow
		object.castShadow = false;
		object.userData.shadow = false;
		send({ type: 'objectParameters', parameter: 'castShadow', uuid: object.uuid, castShadow: false });
		const { setPhysicsFor } = await import('$lib/physics');
		setPhysicsFor(object.uuid, { mode: 'static', sensor: true });
		const { waterPreset } = await import('$lib/water/presets.js');
		wa.setObjectWater(object.uuid, waterPreset(args.preset ?? (kind === 'ocean' ? 'ocean' : kind === 'lake' ? 'lake' : kind === 'tank' ? 'aquarium' : 'pool'), { shape: k.shape }));
		made = true;
	}
	if (!made && args.preset !== undefined) wa.applyWaterPreset(object.uuid, args.preset);
	/** @type {any} */
	const patch = {};
	if (args.level !== undefined) {
		if (typeof args.level !== 'number' || args.level < 0 || args.level > 1) return { error: 'level: how full, 0-1' };
		// 104 A5: the blob's level is a LOCAL Y (the Water panel's slider); the tool's is how full, 0-1 — it was
		// written through as a height, so "level 0.5" on an ocean box 2 m tall set the surface 0.5 m above its middle
		const { fillToLevel } = await import('./waterReport.js');
		patch.level = args.level === 1 ? null : fillToLevel(object, args.level);
	}
	for (const k of ['look', 'waves', 'flow']) {
		if (args[k] === undefined) continue;
		if (!args[k] || typeof args[k] !== 'object' || Array.isArray(args[k])) return { error: k + ': an object of ' + k + ' fields' };
		patch[k] = args[k];
	}
	// mcp-diorama2 (18): `color` (or look.color) tints the whole body — shallow AND deep — so a green pond is green;
	// look.shallowColor / deepColor still set one end each
	if (tint) {
		const { color: _c, ...look } = patch.look ?? {};
		patch.look = { shallowColor: '#' + tint.getHexString(), deepColor: '#' + tint.clone().multiplyScalar(0.35).getHexString(), ...look };
	}
	if (Object.keys(patch).length) wa.updateObjectWater(object.uuid, patch, { immediate: true });
	const water = object.userData.water;
	// 104 A2: how high the waves run, and a warning when a terrain lies inside the band over a large area
	const wr = await import('./waterReport.js');
	const facts = wr.waterFacts(object);
	/** @type {any[]} */
	const grounds = [];
	get(objectsGroup)?.traverse((/** @type {any} */ o) => {
		if (o.userData?.terrain && o.isMesh) grounds.push(o);
	});
	const band = wr.waveBand(object, grounds);
	const warning = wr.waveBandWarning(band);
	const row = {
		uuid: object.uuid,
		name: object.name,
		preset: water?.preset ?? args.preset,
		level: facts ? facts.level : water?.level,
		...(water?.look ? { look: { shallowColor: water.look.shallowColor, deepColor: water.look.deepColor } } : {}),
		...(facts ? { surface: facts.surface } : {}),
		...(facts?.waves ? { waves: { height: facts.waves.height, ...(band ? { groundInBand: band.area } : {}) } } : {}),
		...(warning ? { warnings: [warning] } : {})
	};
	return made ? { created: [row] } : { updated: [{ ...row, ok: true }] };
}

// ---------------------------------------------------------------- W6 sound + music

/**
 * A sound source → a library audio item. A library hash, a `lib:` id or an https URL (fetched by the texture URL
 * rules, the bytes sniffed — WAV / OGG / MP3 / FLAC / M4A / WebM only — and decoded once to prove they ARE audio;
 * nothing is executed). @param {any} source @returns {Promise<{hash: string, name: string, from: string} | {error: string}>}
 */
export async function soundItem(source) {
	const ex = await import('$lib/explorer');
	const s = typeof source === 'string' ? source.trim() : '';
	if (!s) return { error: 'asset: a library sound (its hash or lib: id) or an https URL of a sound file' };
	if (/^https?:/i.test(s)) {
		const { checkTextureUrl } = await import('./lookToolsCore.js');
		const checked = checkTextureUrl(s);
		if (!checked.ok) return { error: 'asset: ' + checked.error };
		const { readHttpsBytes } = await import('./lookTools.js');
		const { FETCH_TIMEOUT_MS } = await import('./imageToolCore.js');
		const abort = new AbortController();
		const timer = setTimeout(() => abort.abort(), FETCH_TIMEOUT_MS);
		/** @type {any} */
		let got;
		try {
			got = await readHttpsBytes(checked.url, fetch, abort.signal, AUDIO_MAX_BYTES);
		} catch {
			got = { error: 'it took over ' + FETCH_TIMEOUT_MS / 1000 + ' s' };
		} finally {
			clearTimeout(timer);
		}
		if (got.error) return { error: s.slice(0, 60) + ': ' + got.error };
		const type = sniffAudio(got.bytes);
		if (!type) return { error: s.slice(0, 60) + ': it is not a sound file this app plays (WAV, OGG, MP3, FLAC, M4A, WebM)' };
		const Ctx = /** @type {any} */ (globalThis).OfflineAudioContext;
		if (Ctx) {
			try {
				await new Ctx(1, 1, 44100).decodeAudioData(got.bytes.slice().buffer);
			} catch {
				return { error: s.slice(0, 60) + ': the file does not decode as audio' };
			}
		}
		const base = String(got.name || 'sound').replace(/\.[a-z0-9]{2,5}$/i, '') || 'sound';
		const item = await ex.addItemFromBytes(/** @type {ArrayBuffer} */ (got.bytes.slice().buffer), base + '.' + type.ext);
		if (!item) return { error: s.slice(0, 60) + ': the library refused it' };
		return { hash: String(item.hash), name: String(item.name), from: 'url' };
	}
	if (s.startsWith('pack:')) return packSoundItem(s);
	const hash = s.startsWith('lib:') ? s.slice(4) : s;
	const item = ex.itemByHash(hash);
	if (!item || item.kind !== 'audio') return { error: 'asset: no sound in the library has that hash (search_assets kinds: ["sound"]; a pack sound is pack:<name>/<file>, your own bytes go through assets upload)' };
	return { hash: String(item.hash), name: String(item.name), from: 'library' };
}

/**
 * mcp-diorama2 (24a, owner): a pack sound `pack:<name>/<file>` → a library item, copied in on first use like an
 * install (into the pack's own folder, the one installing the pack would make, so a later install dedupes by hash).
 * Only a file the pack's manifest lists is fetched, from the pack's own CDN base; capped, sniffed and decoded like a
 * URL sound. An installed pack answers from the library with no fetch.
 * @param {string} id @returns {Promise<{hash: string, name: string, from: string, sharing?: string} | {error: string}>}
 */
export async function packSoundItem(id) {
	const ref = parsePackSoundId(id);
	if (!ref) return { error: 'asset: a pack sound is pack:<name>/<file> as search_assets lists it (kinds: ["sound"])' };
	const pk = await import('$lib/packs');
	if (!(/** @type {any[]} */ (get(pk.packs)).length)) await pk.loadPacks();
	const list = /** @type {any[]} */ (get(pk.packs));
	const ex = await import('$lib/explorer');
	const base = ref.file.split('/').pop() ?? ref.file;
	const installed = list.find((p) => p.name === ref.pack && p.source === 'imported');
	if (installed) {
		const ids = new Set((installed.items ?? []).map((/** @type {any} */ it) => it.id));
		const rec = /** @type {any[]} */ (get(ex.explorerItems)).find((r) => ids.has(r.id) && r.name === base && r.kind === 'audio');
		if (rec) return { hash: String(rec.hash), name: String(rec.name), from: 'pack' };
	}
	const pack = list.find((p) => p.name === ref.pack && p.zip && p.base);
	if (!pack) return { error: 'asset: no sound pack is called "' + ref.pack + '" (search_assets kinds: ["sound"] lists them)' };
	/** @type {any} */
	let manifest;
	try {
		manifest = await packManifest(pack);
	} catch {
		return { error: 'asset: the pack "' + pack.title + '" could not be read — try again' };
	}
	const row = packSoundRows(manifest, pack).find((r) => r.id === 'pack:' + ref.pack + '/' + ref.file);
	if (!row) return { error: 'asset: the pack "' + pack.title + '" has no sound ' + ref.file };
	const { readHttpsBytes } = await import('./lookTools.js');
	const { FETCH_TIMEOUT_MS } = await import('./imageToolCore.js');
	const abort = new AbortController();
	const timer = setTimeout(() => abort.abort(), FETCH_TIMEOUT_MS);
	/** @type {any} */
	let got;
	try {
		got = await readHttpsBytes(String(pack.base) + '/' + ref.file, fetch, abort.signal, AUDIO_MAX_BYTES);
	} catch {
		got = { error: 'it took over ' + FETCH_TIMEOUT_MS / 1000 + ' s' };
	} finally {
		clearTimeout(timer);
	}
	if (got.error) return { error: 'asset: ' + base + ': ' + got.error };
	if (!sniffAudio(got.bytes)) return { error: 'asset: ' + base + ' is not a sound file this app plays' };
	const Ctx = /** @type {any} */ (globalThis).OfflineAudioContext;
	if (Ctx) {
		try {
			await new Ctx(1, 1, 44100).decodeAudioData(got.bytes.slice().buffer);
		} catch {
			return { error: 'asset: ' + base + ' does not decode as audio' };
		}
	}
	const { fileIntoLibrary } = await import('./importFile.js');
	try {
		const folder = String(manifest?.name || pack.title || pack.name).replace(/[*\\/]/g, ' ').trim() || 'Sounds';
		const filed = await fileIntoLibrary(got.bytes, base, folder);
		return { hash: String(filed.item.hash), name: String(filed.item.name), from: 'pack', sharing: filed.sharing, ...(row.licence ? { licence: row.licence } : {}), ...(row.credit ? { credit: row.credit } : {}) };
	} catch (e) {
		return { error: 'asset: the library refused ' + base + ': ' + String(/** @type {any} */ (e)?.message ?? e).slice(0, 80) };
	}
}

/**
 * 102b-sound: `trim` on place_sound / set_music — how this scene plays the file (non-destructive, the
 * Trim and fade editor's setting; one undo step of its own). null resets it. '' = fine, else the error.
 * @param {string} hash @param {any} trim
 */
async function applyTrimArg(hash, trim) {
	if (trim === undefined) return '';
	if (trim !== null && (typeof trim !== 'object' || Array.isArray(trim))) return 'trim: {start, end, fadeIn, fadeOut} seconds and normalize true/false, or null for the original';
	for (const k of ['start', 'end', 'fadeIn', 'fadeOut'])
		if (trim && trim[k] !== undefined && !(typeof trim[k] === 'number' && trim[k] >= 0)) return `trim.${k}: seconds, 0 or more`;
	const sync = await import('$lib/soundEditSync.js');
	sync.commitSoundEdit(hash, trim);
	return '';
}

/** @param {any} args @param {CreateBase} createBase */
async function placeSoundTool(args, createBase) {
	const snd = await soundItem(args.asset ?? args.url ?? args.hash);
	if ('error' in snd) return snd;
	const trimError = await applyTrimArg(snd.hash, args.trim);
	if (trimError) return { error: trimError };
	const volume = args.volume ?? 0.8;
	const radius = args.radius ?? 5;
	if (typeof volume !== 'number' || volume < 0 || volume > 1) return { error: 'volume: 0-1' };
	if (typeof radius !== 'number' || radius <= 0 || radius > 500) return { error: 'radius: metres it is heard at full volume (above 0)' };
	const on = args.on;
	if (on !== undefined && !(on in SOUND_TRIGGERS)) return { error: 'on: what plays it — one of ' + Object.keys(SOUND_TRIGGERS).join(', ') + ' (leave it out to play all the time)' };
	if (on !== undefined && args.object === undefined) return { error: 'on: give object too — the thing that is clicked, entered or hit plays the sound' };
	const loop = args.loop ?? on === undefined;
	/** @type {any} */
	let owner;
	let made = false;
	if (args.object !== undefined) {
		owner = objectOf(String(args.object));
		if (!owner) return { error: 'object: ' + refProblem(args.object) };
		const lock = lockSkip(owner.uuid, owner);
		if (lock) return { error: String(lock) };
	} else {
		const at = args.position === undefined ? [0, 1, 0] : vec3(args.position);
		if (!at) return { error: 'position: [x, y, z] metres' };
		const r = createBase({ kind: 'group', name: String(args.name ?? 'Sound ' + snd.name.replace(/\.\w+$/, '')).slice(0, 120), position: at });
		if (r.error) return { error: r.error };
		owner = objectOf(r.uuid);
		if (!owner) return { error: 'the sound holder could not be made' };
		made = true;
	}
	// the Explorer asset first (above), then the node in the owner's graph — the node editor's path, one undo step
	const { createFlowNodesTool } = await import('./flowTools.js');
	const nodes = [{ type: 'sound', ref: 'snd', data: { hash: snd.hash, file: snd.name, volume, radius, rolloff: 1, loop, playing: on === undefined } }];
	const edges = [];
	if (on !== undefined) {
		nodes.push({ type: /** @type {any} */ (SOUND_TRIGGERS)[on], ref: 'on', data: /** @type {any} */ ({}) });
		edges.push({ from: 'on', to: 'snd', toHandle: 'trigger' });
	}
	const done = /** @type {any} */ (createFlowNodesTool({ graph: owner.uuid, nodes, edges }, { allow: ['sound'] }));
	if (done.error) return { error: 'the sound node: ' + done.error, ...(made ? { created: [{ uuid: owner.uuid, name: owner.name }] } : {}) };
	// the bytes reach every peer the way the Inspector's sound pick sends them
	try {
		const { sendAsset } = await import('$lib/assetShare');
		sendAsset(snd.hash);
	} catch {
		/* peers pull a missing hash themselves */
	}
	const row = { uuid: owner.uuid, name: owner.name, sound: snd.hash, file: snd.name, node: done.created?.[0]?.id, ...(on ? { on } : {}), ...(snd.from === 'url' ? { addedToLibrary: true } : {}), ...(args.trim !== undefined ? { trim: args.trim } : {}) };
	return made ? { created: [row] } : { updated: [{ ...row, ok: true }] };
}

/** the music track had no undo (the Inspector's pick is a plain write): the kind is registered when the tool first
 * runs — before any entry of it can exist — so this module's body stays free of side effects (it is in the
 * assistant's static graph and the catalog generator's SSR load) @type {any} */
let musicModule = null;

/** @returns {Promise<any>} sceneMusic, with the 'music' history kind registered */
async function musicWithUndo() {
	if (musicModule) return musicModule;
	const sm = await import('$lib/sceneMusic');
	registerHistoryKind('music', (/** @type {any} */ _entry, /** @type {any} */ state) => {
		sm.commitMusic({ hash: state.hash, name: state.name, playing: state.playing, volume: state.volume, startedAt: state.playing ? sessionNow() : 0 });
		return true;
	});
	return (musicModule = sm);
}

/** @param {any} args */
async function setMusicTool(args) {
	const sm = await musicWithUndo();
	const before = { ...get(sm.music) };
	const pick = (/** @type {any} */ m) => ({ hash: m.hash ?? null, name: m.name ?? '', playing: !!m.playing, volume: m.volume ?? 0.6 });
	if (args.asset === null || args.stop === true) {
		if (args.asset === null) sm.setMusicTrack(null);
		else sm.setMusicPlaying(false);
	} else {
		if (args.asset !== undefined) {
			const snd = await soundItem(args.asset);
			if ('error' in snd) return snd;
			sm.setMusicTrack(snd.hash, snd.name);
		} else if (!before.hash) return { error: 'asset: the track (a library sound or an https URL), or null to clear it' };
		if (args.volume !== undefined) {
			if (typeof args.volume !== 'number' || args.volume < 0 || args.volume > 1) return { error: 'volume: 0-1' };
			sm.setMusicVolume(args.volume);
		}
		if (args.play === true && !get(sm.music).playing) sm.setMusicPlaying(true);
	}
	const after = get(sm.music);
	recordEntry({ kind: 'music', before: pick(before), after: pick(after) });
	if (args.trim !== undefined) {
		if (!after.hash) return { error: 'trim: there is no music track to trim' };
		const trimError = await applyTrimArg(after.hash, args.trim);
		if (trimError) return { error: trimError };
	}
	return { updated: [{ uuid: 'scene', ok: true, music: after.name || after.hash || null, playing: !!after.playing, volume: after.volume }] };
}

// ---------------------------------------------------------------- the dispatch

/**
 * @param {string} name one of WORLD_TOOL_NAMES @param {any} args @param {CreateBase} createBase
 * @returns {Promise<any>}
 */
export async function worldTool(name, args, createBase) {
	const a = args && typeof args === 'object' ? args : {};
	switch (name) {
		case 'search_assets':
			return searchAssetsTool(a);
		case 'place_asset':
			return placeAssetTool(a);
		case 'prefab':
			return prefabTool(a);
		case 'create_particles':
			return createParticlesTool(a, createBase);
		case 'scatter':
			return scatterTool(a);
		case 'terrain':
			return terrainTool(a, createBase);
		case 'water':
			return waterTool(a, createBase);
		case 'place_sound':
			return placeSoundTool(a, createBase);
		case 'set_music':
			return setMusicTool(a);
		default:
			return { error: 'unknown world tool ' + name };
	}
}

// ---------------------------------------------------------------- schemas

const V3 = { type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3 };
const PATTERN_LIST = Object.entries(TEXTURE_PATTERNS)
	.map(([k, v]) => k + ' (' + v + ')')
	.join(', ');
/** the `pattern` schema set_material and terrain layers share (L7) */
export const PATTERN_SCHEMA = {
	description:
		'a procedural texture by name — ' + PATTERN_LIST + ' — or {name, colors: [dark, light, …], scale: repeats of the motif (1 = its own), seed, size: 128|256|512|1024}. It becomes a library image, shared as the person\'s setting allows.'
};

export const WORLD_AI_TOOLS = [
	{
		type: 'function',
		function: {
			name: 'search_assets',
			description:
				'Find assets to build with, by words and kind: models and prefabs to place, sounds, images, CC0 materials and HDRIs. Searches the shared library, the packs (models, and the sounds of the sound packs: pack:<name>/<file>), your prefabs and Poly Haven. Each result has an id, name, kind, source, licence, size when known, and how to use it. Read-only.',
			parameters: {
				type: 'object',
				properties: {
					query: { type: 'string', description: 'words, e.g. "pine tree", "wooden crate", "campfire crackle"; empty lists everything of the kinds' },
					kinds: { type: 'array', items: { type: 'string', enum: [...ASSET_KINDS] }, description: 'default all' },
					sources: { type: 'array', items: { type: 'string', enum: ['library', 'packs', 'prefabs', 'cc0'] }, description: 'default all' },
					limit: { type: 'integer', minimum: 1, maximum: MAX_RESULTS, description: 'default 12' }
				}
			}
		}
	},
	{
		type: 'function',
		function: {
			name: 'place_asset',
			description:
				'Place a model or prefab found with search_assets, the way dragging it from the Asset Browser does (replicated, one undo step). count + spacing make a row; yaw turns it. Returns the new uuids. A model by URL goes through import_model instead.',
			parameters: {
				type: 'object',
				properties: {
					asset: { type: 'string', description: 'an id from search_assets: lib:<hash>, pack:<pack>/<item> or prefab:<id>' },
					position: { ...V3, description: 'world metres; the model stands on this point' },
					yaw: { type: 'number', description: 'radians about the up axis' },
					scale: { type: 'number', description: 'a size factor (1 = as authored)' },
					count: { type: 'integer', minimum: 1, maximum: MAX_PLACE, description: 'copies in a row (default 1)' },
					spacing: { type: 'number', description: 'metres between copies (default 2)' },
					name: { type: 'string' }
				},
				required: ['asset']
			}
		}
	},
	{
		type: 'function',
		function: {
			name: 'prefab',
			description:
				'Prefabs (stamps): mode "save" keeps objects (with their materials, flows and behaviours) as a prefab in this person\'s library and returns its id; one rigged character keeps its rig, clips and pose. mode "place" puts copies of a prefab into the scene with fresh ids (count + spacing for a row), one undo step. ' +
				'The library (local to this person): list (folders, tags, copies in the scene), tags (tags, or addTags / removeTags), move (prefab or prefabs into folder), rename (name), update (objects = re-save it from them, the person gets an Undo; instances: "update" / "reset" = its copies in the scene follow, one undo step).',
			parameters: {
				type: 'object',
				properties: {
					mode: { type: 'string', enum: ['save', 'place', 'list', 'tags', 'move', 'rename', 'update'] },
					objects: { type: 'array', items: { type: 'string' }, maxItems: 200, description: 'save: the uuids to keep together; update: re-save the prefab from these' },
					name: { type: 'string', description: 'save / rename: the prefab\'s name' },
					prefab: { type: 'string', description: 'place / tags / move / rename / update: the prefab id (prefab:…) or its name' },
					prefabs: { type: 'array', items: { type: 'string' }, description: 'move: several prefabs' },
					tags: { type: 'array', items: { type: 'string' }, description: 'tags: the whole tag list' },
					addTags: { type: 'array', items: { type: 'string' } },
					removeTags: { type: 'array', items: { type: 'string' } },
					folder: { type: 'string', description: 'move: the prefab folder "Kitchen/Chairs" ("" = top level)' },
					instances: { type: 'string', enum: ['update', 'reset'], description: 'update: bring its copies in the scene along (reset drops their overrides)' },
					position: V3,
					yaw: { type: 'number' },
					count: { type: 'integer', minimum: 1, maximum: MAX_PLACE },
					spacing: { type: 'number' }
				}
			}
		}
	},
	{
		type: 'function',
		function: {
			name: 'create_particles',
			description:
				'Particles by preset name: ' +
				PARTICLE_PRESETS.map((p) => p.key).join(', ') +
				'. Without object it places an invisible emitter (an empty group, nothing drawn but the particles) at position (rain and snow hang at cloud height over it); with object it attaches to that object (a torch, a campfire log). overrides tune any field (count, lifetime, speed, gravity, sizeStart, colorStart, colorEnd, opacity, …). remove: true takes them off. One undo step.',
			parameters: {
				type: 'object',
				properties: {
					preset: { type: 'string', enum: PARTICLE_PRESETS.map((p) => p.key) },
					object: { type: 'string', description: 'attach to this object (uuid) instead of placing an emitter' },
					position: V3,
					name: { type: 'string' },
					overrides: { type: 'object', description: 'particle fields: ' + Object.keys(PARTICLE_DEFAULTS).join(', ') },
					remove: { type: 'boolean' }
				}
			}
		}
	},
	{
		type: 'function',
		function: {
			name: 'scatter',
			description:
				'Scatter many instances over a terrain or any mesh (a forest on hills, rocks on a beach, flowers on a slope): asset = a primitive (Box, Sphere, Cone, Cylinder, Capsule, Dodecahedron) or a model id from search_assets, or assets = up to 8 mixed evenly. density per m² (or count), scale range, rules {slope: [min°, max°], height: [min, max] m, layer: {i, min}} keep them where they belong. Cheap instancing, seeded (the same on every peer; seed picks another layout). avoid (or rules.avoid) = up to 16 places nothing lands on: an object uuid (its footprint: a path, a house, a portal), {uuid, radius} or {position, radius} (a clear circle, metres). All the assets of one call make ONE set (id names it). source = the uuid of an object you built: up to 200 REAL copies of it (editable, with its children, materials and behaviour) instead of instances — for one or a few copies in a row or mirrored, use duplicate. Returns the set id (or the copies\' uuids); remove: <set id> deletes a set. One undo step.',
			parameters: {
				type: 'object',
				properties: {
					surface: { type: 'string', description: 'the terrain or mesh uuid' },
					asset: { type: 'string' },
					assets: { type: 'array', items: { type: 'string' }, maxItems: 8 },
					density: { type: 'number', description: 'instances per square metre, 0.01-4 (default 0.2)' },
					count: { type: 'integer', description: 'or an exact count, 1-8000' },
					scale: { description: '[min, max] size factors (default [0.8, 1.2]) or one number' },
					spacing: { type: 'number', description: 'minimum metres between instances' },
					randomRotation: { type: 'boolean', description: 'default true' },
					rules: { type: 'object', description: '{slope: [0, 25] degrees from flat, height: [min, max] metres, layer: {i: paint layer 0-3, min: 0-1}, avoid: the same list as avoid}' },
					seed: { type: 'integer', description: 'the same seed puts them in the same spots; another seed, another layout' },
					source: { type: 'string', description: 'the uuid of an object in the scene: scatter real copies of it (max 200) instead of asset' },
					avoid: { type: 'array', maxItems: 16, items: { anyOf: [{ type: 'string' }, { type: 'object', properties: { uuid: { type: 'string' }, position: V3, radius: { type: 'number' } } }] }, description: 'places to keep clear: an object uuid (its footprint), {uuid, radius} or {position, radius} (a circle, metres)' },
					id: { type: 'string', description: 'a name for the set (default from the first asset); remove takes it' },
					tint: { type: 'number', description: '0-1 colour variation' },
					sink: { type: 'number', description: 'metres pushed into the ground' },
					collider: { type: 'string', enum: ['none', 'box', 'sphere', 'hull'], description: 'physics for the instances (default none)' },
					remove: { type: 'string', description: 'a set id to delete instead' }
				},
				required: ['surface']
			}
		}
	},
	{
		type: 'function',
		function: {
			name: 'terrain',
			description:
				'Make or change a terrain. Without uuid it makes one (size metres, at position); with uuid it changes that one. Shape by noise: height (the highest peak, metres — the answer says the peak it got), detail (0.005-0.6), octaves, ridged, warp, edges (flat|island|bowl: island sinks the rim below the water so it rises out of a sea — rim metres, default -2 on a new island; bowl raises the rim), seed; amplitude is the raw noise scale if you want it. Sculpt with ops [{op: raise|lower|smooth|flatten, at: [x, z] from the terrain\'s centre, radius, strength 0-1, height (metres, raise/lower), passes}] and paint with {op: "paint", at, radius, layer 0-3, strength}; a flatten answers pad {y (world height of the flat ground), radius, at} to build on. layers: up to 4 {color, texture (a library hash or a pattern name like grass, sand, stone), tiling} — layer 0 covers the ground until you paint the others; paintBy: "height" paints them for you, layer 0 in the low ground up to the last on the peaks. One undo step.',
			parameters: {
				type: 'object',
				properties: {
					uuid: { type: 'string' },
					name: { type: 'string' },
					position: V3,
					size: { type: 'number', minimum: 1, maximum: 200 },
					height: { type: 'number', minimum: 0, maximum: 100, description: 'the highest peak, metres' },
					amplitude: { type: 'number', minimum: 0, maximum: 40, description: 'the raw noise scale (height sets it for you)' },
					paintBy: { type: 'string', enum: ['height'], description: 'paint the layers by height: layer 0 low, the last layer on the peaks' },
					detail: { type: 'number' },
					octaves: { type: 'integer', minimum: 1, maximum: 6 },
					ridged: { type: 'boolean' },
					warp: { type: 'number' },
					edges: { type: 'string', enum: ['flat', 'island', 'bowl'] },
					rim: { type: 'number', maximum: 0, minimum: -20, description: 'island only: how far the edge sinks (metres, default -2 on a new island)' },
					seed: { type: 'integer' },
					ops: { type: 'array', maxItems: 64, items: { type: 'object' } },
					layers: { type: 'array', maxItems: 4, items: { type: 'object', properties: { color: { type: 'string' }, texture: { type: 'string' }, pattern: PATTERN_SCHEMA, tiling: { type: 'number' } } } },
					force: { type: 'boolean', description: 'reshape even though it was hand-sculpted (the sculpting is lost)' }
				}
			}
		}
	},
	{
		type: 'function',
		function: {
			name: 'water',
			description:
				'Water: without uuid it makes a body of water — kind tank, pool, round, lake or ocean, size [w, h, d] (round: [diameter, depth, diameter]), at position (its bottom centre). With uuid it changes one (or makes an object water with a preset). preset: pool, aquarium, ocean, lake, river, lava, swamp, toxic, ice. level 0-1 (how full; 1 = to the top), color (tints the whole body, shallow to deep), look {shallowColor, deepColor, clarity, foam, …}, waves {count, amplitude, wavelength, speed, direction}, flow. Things float in it in Play. remove: true makes it a plain object again. The answer gives surface (world height of the still water) and waves {height} (how far they rise and fall), and warns when a terrain lies inside that band. One undo step.',
			parameters: {
				type: 'object',
				properties: {
					uuid: { type: 'string' },
					kind: { type: 'string', enum: Object.keys(WATER_SHAPES) },
					preset: { type: 'string' },
					size: { type: 'array', items: { type: 'number' } },
					position: V3,
					name: { type: 'string' },
					level: { type: 'number' },
					color: { type: 'string' },
					look: { type: 'object' },
					waves: { type: 'object' },
					flow: { type: 'object' },
					remove: { type: 'boolean' }
				}
			}
		}
	},
	{
		type: 'function',
		function: {
			name: 'place_sound',
			description:
				'A sound in the world: asset = a sound from search_assets kinds ["sound"] — a library hash / lib: id, or a pack sound pack:<name>/<file> (copied into the library on first use) — or an https URL of a sound file (it is checked and added to the library first). A sound you made or fetched yourself goes through assets upload (base64 bytes → a hash), so a site without CORS does not matter. Positional: heard near position (or on object), radius metres. Without on it loops all the time (a campfire crackle, a river); on: click | enter | exit | grab | hit plays it once when that happens on the object. One undo step for the file\'s node and its wiring.',
			parameters: {
				type: 'object',
				properties: {
					asset: { type: 'string', description: 'lib:<hash>, a library hash, pack:<name>/<file>, or https://…' },
					object: { type: 'string', description: 'put the sound on this object (uuid) instead of at position' },
					position: V3,
					name: { type: 'string' },
					volume: { type: 'number', minimum: 0, maximum: 1 },
					radius: { type: 'number' },
					loop: { type: 'boolean' },
					on: { type: 'string', enum: Object.keys(SOUND_TRIGGERS) },
					trim: {
						type: ['object', 'null'],
						description:
							'how this scene plays the file, without changing it: start / end (seconds into the file; end 0 = its end), fadeIn / fadeOut (seconds), normalize (true = the loudest moment at -1 dB). Every player of this file in the scene uses it (sound nodes, timeline clips, the music, videos). null = the original. Its own undo step.',
						properties: { start: { type: 'number' }, end: { type: 'number' }, fadeIn: { type: 'number' }, fadeOut: { type: 'number' }, normalize: { type: 'boolean' } }
					}
				},
				required: ['asset']
			}
		}
	},
	{
		type: 'function',
		function: {
			name: 'set_music',
			description:
				'The scene\'s background music, heard by everyone in sync: asset = a library sound (hash / lib:), a pack sound pack:<name>/<file>, an https URL, or the hash assets upload gave you for your own music (null clears it), volume 0-1, play / stop. One undo step.',
			parameters: {
				type: 'object',
				properties: {
					asset: { type: ['string', 'null'] },
					volume: { type: 'number', minimum: 0, maximum: 1 },
					play: { type: 'boolean' },
					stop: { type: 'boolean' },
					trim: {
						type: ['object', 'null'],
						description:
							'how this scene plays the file, without changing it: start / end (seconds into the file; end 0 = its end), fadeIn / fadeOut (seconds), normalize (true = the loudest moment at -1 dB). Every player of this file in the scene uses it (sound nodes, timeline clips, the music, videos). null = the original. Its own undo step.',
						properties: { start: { type: 'number' }, end: { type: 'number' }, fadeIn: { type: 'number' }, fadeOut: { type: 'number' }, normalize: { type: 'boolean' } }
					}
				}
			}
		}
	}
];

export const WORLD_PROMPT =
	'World tools: search_assets then place_asset for models; terrain (noise + sculpt ops + paint layers), scatter on it, water, create_particles by preset, place_sound (looping or on click / enter) and set_music. set_material takes pattern: wood, brick, marble, tiles, grass … for a procedural texture.';
