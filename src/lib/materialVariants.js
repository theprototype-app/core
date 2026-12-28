// 102b-embed row 16 — MATERIAL VARIANTS, the runtime half: save the current look as a named variant,
// switch (ONE undo step, the existing `materials` message per mesh), rename / remove, and the
// `variants` list's own replication (objectparams 'variants', checked by wireValidate with
// materialVariantsCore.variantsVerdict). The data shape and the check: materialVariantsCore.js.
import { get } from 'svelte/store';
import { objectsGroup, pokeScene } from '../stores/sceneStore';
import { peers, showToast } from '../stores/appStore';
import { recordEntry, sameJson, beginHistoryBatch, endHistoryBatch, historyBatchOpen } from './history';
import { registerHistoryKind, registerHistoryMerge } from './historyKinds';
import { withWireBatch } from './wireBatch';
import { materialsPayload } from './materialsHandler';
import { replaceMaterials } from './materialPresets';
import { normalizeVariants, findLook, freeVariantName, cleanVariantName, meshesUnder, nodeAt, pathFrom, MAX_VARIANTS } from './materialVariantsCore.js';
import { MathUtils } from 'three';

// the wire's apply step (commandsHandler) takes THE check from this chunk
export { normalizeVariants };
import { parseCheckedMaterials } from './loadGuard.js';
import { settleSlotGroups } from './slotGroups.js';
import { syncSlotDraw } from './slotDraw.js';

/** @param {string} uuid */
function objectOf(uuid) {
	return get(objectsGroup)?.getObjectByProperty('uuid', uuid) ?? null;
}

/** the object's variant list, checked (null = none) @param {any} object */
export function variantsOf(object) {
	return normalizeVariants(object?.userData?.variants);
}

/** apply + replicate the LIST (no history) @param {any} object @param {any} value null = remove */
function writeVariants(object, value) {
	const clean = value === null ? null : normalizeVariants(value);
	if (clean) object.userData.variants = clean;
	else delete object.userData.variants;
	/** @type {any} */
	const peer = get(peers);
	peer?.send({ type: 'objectparams', parameter: 'variants', uuid: object.uuid, variants: clean });
	pokeScene();
}

/** one history entry for a list change @param {any} object @param {any} before @param {any} after */
function commitList(object, before, after) {
	if (sameJson(before, after)) return false;
	writeVariants(object, after);
	recordEntry({ kind: 'variants', uuid: object.uuid, before: { variants: before }, after: { variants: after } });
	return true;
}

/** what every mesh under the holder wears now, keyed by path @param {any} holder */
function captureLook(holder) {
	/** @type {Record<string, any>} */
	const mats = {};
	for (const { path, mesh } of meshesUnder(holder)) mats[path] = structuredClone(materialsPayload(mesh));
	return mats;
}

/**
 * Save what the object (or every mesh of the group) wears now as a variant. An existing name is
 * overwritten (that look only); a new one is appended. The saved look becomes the active one.
 * @param {string} uuid @param {string} [name] @returns {string} the name saved under ('' = nothing)
 */
export function saveVariant(uuid, name) {
	const object = objectOf(uuid);
	if (!object) return '';
	const before = variantsOf(object);
	const mats = captureLook(object);
	if (!Object.keys(mats).length) {
		showToast('Nothing to save: this object has no material');
		return '';
	}
	const looks = before ? before.looks.map((l) => ({ ...l })) : [];
	const asked = cleanVariantName(name ?? '');
	const existing = asked ? findLook(before, asked) : null;
	const label = existing ? existing.name : asked || freeVariantName(before);
	if (existing) looks[looks.findIndex((l) => l.name === existing.name)] = { name: label, mats };
	else {
		if (looks.length >= MAX_VARIANTS) {
			showToast(`At most ${MAX_VARIANTS} variants on one object`);
			return '';
		}
		looks.push({ name: label, mats });
	}
	const after = normalizeVariants({ active: label, looks });
	if (!after) {
		showToast('This look is too large to keep as a variant');
		return '';
	}
	commitList(object, before, after);
	return label;
}

/**
 * Switch the object to a saved variant, as an EDIT: every mesh gets the look's materials through
 * the existing `materials` path, the active name changes, ONE undo step for all of it.
 * @param {string} uuid @param {string} name @returns {boolean}
 */
export function switchVariant(uuid, name) {
	const object = objectOf(uuid);
	const before = variantsOf(object);
	const look = findLook(before, name);
	if (!object || !before || !look) return false;
	const run = () => {
		for (const [path, payload] of Object.entries(look.mats)) {
			const mesh = nodeAt(object, path);
			if (mesh?.isMesh) replaceMaterials(mesh.uuid, () => structuredClone(payload));
		}
		commitList(object, before, { ...before, active: look.name });
	};
	if (historyBatchOpen()) withWireBatch(run);
	else {
		beginHistoryBatch();
		try {
			withWireBatch(run);
		} finally {
			endHistoryBatch(`Variant "${look.name}"`);
		}
	}
	return true;
}

/** @param {string} uuid @param {string} from @param {string} to @returns {boolean} */
export function renameVariant(uuid, from, to) {
	const object = objectOf(uuid);
	const before = variantsOf(object);
	const look = findLook(before, from);
	const name = cleanVariantName(to);
	if (!object || !before || !look || !name) return false;
	const clash = findLook(before, name);
	if (clash && clash !== look) {
		showToast(`A variant called "${clash.name}" already exists`);
		return false;
	}
	const after = {
		active: before.active === look.name ? name : before.active,
		looks: before.looks.map((l) => (l === look ? { ...l, name } : l))
	};
	return commitList(object, before, normalizeVariants(after));
}

/** remove one variant (the materials the object wears stay) @param {string} uuid @param {string} name */
export function removeVariant(uuid, name) {
	const object = objectOf(uuid);
	const before = variantsOf(object);
	const look = findLook(before, name);
	if (!object || !before || !look) return false;
	const looks = before.looks.filter((l) => l !== look);
	const after = looks.length ? normalizeVariants({ active: before.active === look.name ? '' : before.active, looks }) : null;
	return commitList(object, before, after);
}

// a peer's list arrives in commandsHandler ('variants', inline: the wire handler stays off this chunk)

registerHistoryKind('variants', (entry, state) => {
	const object = objectOf(entry.uuid);
	if (!object) {
		showToast('Cannot undo/redo: the object no longer exists');
		return false;
	}
	writeVariants(object, state?.variants ?? null);
	return true;
});

registerHistoryMerge('variants', {
	merge: () => false,
	noop: (e) => sameJson(e.before, e.after)
});

/** debug / e2e: the list an object holds (names + active + mesh paths) @param {string} uuid */
export function variantsDebug(uuid) {
	const v = variantsOf(objectOf(uuid));
	return v ? { active: v.active, looks: v.looks.map((l) => ({ name: l.name, paths: Object.keys(l.mats) })) } : null;
}

// 102b-embed row 16 — Set Variant's LOCAL switch (flowRuntime loads this chunk lazily)
/** 102b-embed row 16: what Set Variant last showed on a holder @type {WeakMap<any, {mats: any, material: any}>} */
const variantShown = new WeakMap();

/** a peer's `variants` message, after wireValidate's shape check: the full check, then the write; true = written
 * @param {any} root @param {string} uuid @param {any} variants */
export function setVariantsMessage(root, uuid, variants) {
	const clean = variants === null ? null : normalizeVariants(variants);
	const mesh = root.getObjectByProperty('uuid', uuid);
	if ((variants !== null && !clean) || !mesh) return false;
	if (clean) mesh.userData.variants = clean;
	else delete mesh.userData.variants;
	return true;
}

/** Set Variant node: show the look on each wired object @param {any} root @param {any} objects @param {string} name */
export function showVariantNodes(root, objects, name) {
	for (const uuid of Array.isArray(objects) ? objects : [objects]) {
		const object = typeof uuid === 'string' && uuid ? root.getObjectByProperty('uuid', uuid) : null;
		if (object) showVariantLocal(object, name);
	}
}

/**
 * 102b-embed row 16: show a saved material variant on THIS device: no undo, no message (every peer
 * runs the same replicated graph and sees the same trigger). Each mesh's payload goes through the
 * guarded material parser, as a `materials` message does. @param {any} object @param {string} name
 * @returns {boolean} whether the look was found
 */
export function showVariantLocal(object, name) {
	const look = findLook(normalizeVariants(object?.userData?.variants), name);
	if (!object || !look) return false;
	// a repeated trigger costs nothing: same look AND the first mesh still wears what this showed
	// (an Inspector switch or a peer's look since then changes that material, and this shows again)
	const first = nodeAt(object, Object.keys(look.mats)[0] ?? '');
	const last = variantShown.get(object);
	if (last && last.mats === look.mats && last.material === first?.material) return true;
	for (const [path, payload] of Object.entries(look.mats)) {
		const mesh = nodeAt(object, path);
		if (!mesh?.isMesh) continue;
		const built = parseCheckedMaterials(payload, 'device', 'materials');
		const list = built ? payload.materials.map((/** @type {any} */ m) => built[m.uuid]).filter(Boolean) : [];
		if (!list.length) continue;
		list.forEach((/** @type {any} */ m, /** @type {number} */ i) => {
			if (payload.mapDataUrls?.[i]) m.userData.mapDataUrl = payload.mapDataUrls[i];
		});
		mesh.material = list.length === 1 ? list[0] : list;
		if (Array.isArray(payload.groups) && mesh.geometry) {
			mesh.geometry.clearGroups();
			for (const g of payload.groups) mesh.geometry.addGroup(g.start, g.count, g.materialIndex);
		}
		settleSlotGroups(mesh);
		syncSlotDraw(mesh);
	}
	variantShown.set(object, { mats: look.mats, material: first?.material });
	return true;
}

// 102b-embed row 16 — MATERIAL VARIANTS in glTF: KHR_materials_variants, read on import and written
// on export (https://github.com/KhronosGroup/glTF/tree/main/extensions/2.0/Khronos/KHR_materials_variants).
//
// IMPORT: the file's variant names become the root's `userData.variants` (materialVariantsCore's
// shape); for each mesh a primitive mapping names, the mapped material is serialised as that look's
// payload, and a mesh with no mapping for a variant keeps its own material in that look. The list
// passes normalizeVariants like every other way in.
// EXPORT: a GLTFExporter plugin. Every look's materials are written as extra glTF materials and each
// primitive gets its `mappings`; the root lists the names. Our own `extras.variants` copy is left out
// (the extension carries it). A viewer that does not read the extension shows the default materials.

export const VARIANTS_EXT = 'KHR_materials_variants';
const TEXTURE_KEYS = ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'emissiveMap', 'aoMap', 'alphaMap', 'bumpMap'];

/** the file's names, cleaned and unique, at most MAX_VARIANTS @param {any[]} list */
function namesOf(list) {
	/** @type {string[]} */
	const names = [];
	const seen = new Set();
	for (let i = 0; i < list.length && names.length < MAX_VARIANTS; i++) {
		const base = cleanVariantName(list[i]?.name) || `Variant ${i + 1}`;
		let name = base;
		for (let n = 2; seen.has(name.toLowerCase()); n++) name = `${base.slice(0, 54)} ${n}`;
		seen.add(name.toLowerCase());
		names.push(name);
	}
	return names;
}

/**
 * Read KHR_materials_variants from a parsed glTF onto `gltf.scene.userData.variants`.
 * @param {any} gltf three's GLTFLoader result @returns {Promise<number>} how many variants were kept
 */
export async function readGltfVariants(gltf) {
	const parser = gltf?.parser;
	const root = gltf?.scene;
	const list = parser?.json?.extensions?.[VARIANTS_EXT]?.variants;
	if (!root || !Array.isArray(list) || !list.length) return 0;
	const names = namesOf(list);
	/** @type {{name: string, mats: Record<string, any>}[]} */
	const looks = names.map((name) => ({ name, mats: {} }));
	let mapped = false;
	for (const { path, mesh } of meshesUnder(root)) {
		const assoc = parser.associations?.get(mesh);
		const primitive = assoc && parser.json.meshes?.[assoc.meshes]?.primitives?.[assoc.primitives];
		const mappings = primitive?.extensions?.[VARIANTS_EXT]?.mappings;
		if (!Array.isArray(mappings)) continue;
		const own = mesh.material;
		for (let v = 0; v < looks.length; v++) {
			const hit = mappings.find((/** @type {any} */ m) => Array.isArray(m?.variants) && m.variants.includes(v) && Number.isInteger(m.material));
			if (hit) {
				mesh.material = await parser.getDependency('material', hit.material);
				parser.assignFinalMaterial(mesh); // vertex colours / flat shading / skinning, as the loader does for its own
				mapped = true;
			}
			looks[v].mats[path] = structuredClone(materialsPayload(mesh));
			mesh.material = own;
		}
	}
	if (!mapped) return 0;
	const value = normalizeVariants({ active: '', looks: looks.filter((l) => Object.keys(l.mats).length) });
	if (!value) return 0;
	root.userData.variants = value;
	return value.looks.length;
}

/** the nearest object (the mesh itself first) holding variants @param {any} mesh */
function holderOf(mesh) {
	for (let at = mesh; at; at = at.parent) if (at.userData?.variants) return at;
	return null;
}

/** wait until every texture image of these materials can be drawn; one that cannot is left out
 * @param {any[]} materials */
async function imagesReady(materials) {
	const waits = [];
	for (const material of materials)
		for (const key of TEXTURE_KEYS) {
			const image = material?.[key]?.image;
			if (typeof HTMLImageElement === 'undefined' || !(image instanceof HTMLImageElement) || image.complete) continue;
			waits.push(
				new Promise((resolve) => {
					image.addEventListener('load', resolve, { once: true });
					image.addEventListener('error', resolve, { once: true });
				})
			);
		}
	await Promise.all(waits);
	for (const material of materials)
		for (const key of TEXTURE_KEYS) {
			const image = material?.[key]?.image;
			if (typeof HTMLImageElement !== 'undefined' && image instanceof HTMLImageElement && !image.naturalWidth) material[key] = null;
		}
}

class VariantsPlugin {
	/** @param {any} writer */
	constructor(writer) {
		this.writer = writer;
		this.name = VARIANTS_EXT;
		/** @type {string[]} */
		this.names = [];
		/** this plugin's own pending work (it waits for the writer's other pending images, never for itself) */
		this.own = new Set();
	}

	/** @param {any[]} input */
	beforeParse(input) {
		const seen = new Set();
		for (const root of input)
			root?.traverse?.((/** @type {any} */ node) => {
				const v = node.userData?.variants ? normalizeVariants(node.userData.variants) : null;
				for (const look of v?.looks ?? [])
					if (!seen.has(look.name)) {
						seen.add(look.name);
						this.names.push(look.name);
					}
			});
	}

	/** our own copy rides the extension instead of extras @param {any} object @param {any} nodeDef */
	writeNode(object, nodeDef) {
		if (!nodeDef.extras?.variants) return;
		delete nodeDef.extras.variants;
		if (!Object.keys(nodeDef.extras).length) delete nodeDef.extras;
	}

	/** @param {any} mesh @param {any} meshDef */
	writeMesh(mesh, meshDef) {
		if (!this.names.length) return;
		const holder = holderOf(mesh);
		const variants = holder ? normalizeVariants(holder.userData.variants) : null;
		const path = holder ? pathFrom(holder, mesh) : null;
		if (!variants || path === null) return;
		const work = this.mapMesh(mesh, meshDef, variants, path);
		this.own.add(work);
		this.writer.pending.push(work);
	}

	/** @param {any} mesh @param {any} meshDef @param {any} variants @param {string} path */
	async mapMesh(mesh, meshDef, variants, path) {
		const writer = this.writer;
		const groups = Array.isArray(mesh.material) ? mesh.geometry.groups : [{ materialIndex: 0 }];
		/** @type {Map<number, number[]>[]} per primitive: glTF material index -> variant indices */
		const byPrimitive = meshDef.primitives.map(() => new Map());
		for (const look of variants.looks) {
			const payload = look.mats[path];
			const v = this.names.indexOf(look.name);
			if (!payload || v < 0) continue;
			const built = parseCheckedMaterials(payload, 'device', 'materials');
			const list = built ? payload.materials.map((/** @type {any} */ m) => built[m.uuid]).filter(Boolean) : [];
			// a look captured from the live material shares its uuid, and the writer caches by uuid
			for (const m of list) m.uuid = MathUtils.generateUUID();
			await imagesReady(list);
			for (let p = 0; p < meshDef.primitives.length; p++) {
				const material = list[groups[p]?.materialIndex ?? 0] ?? list[0];
				if (!material) continue;
				const index = await writer.processMaterialAsync(material, mesh.geometry);
				if (typeof index !== 'number') continue;
				const at = byPrimitive[p].get(index) ?? [];
				at.push(v);
				byPrimitive[p].set(index, at);
			}
		}
		byPrimitive.forEach((map, p) => {
			if (!map.size) return;
			const primitive = meshDef.primitives[p];
			primitive.extensions = primitive.extensions ?? {};
			primitive.extensions[VARIANTS_EXT] = { mappings: [...map].map(([material, list]) => ({ material, variants: list })) };
		});
		// images the material writes queued after the writer started waiting: wait for them here
		await Promise.all(writer.pending.filter((/** @type {any} */ p) => !this.own.has(p)));
	}

	afterParse() {
		if (!this.names.length) return;
		const json = this.writer.json;
		json.extensions = json.extensions ?? {};
		json.extensions[VARIANTS_EXT] = { variants: this.names.map((name) => ({ name })) };
		this.writer.extensionsUsed[VARIANTS_EXT] = true;
	}
}

/** Make an exporter write KHR_materials_variants. @template T @param {T} exporter @returns {T} */
export function withVariants(exporter) {
	/** @type {any} */ (exporter).register((/** @type {any} */ writer) => new VariantsPlugin(writer));
	return exporter;
}
