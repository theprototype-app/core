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
import * as THREE from 'three';
import { parseCheckedMaterials } from './loadGuard.js';
import { materialsPayload } from './materialsHandler';
import { normalizeVariants, cleanVariantName, meshesUnder, pathFrom, MAX_VARIANTS } from './materialVariantsCore.js';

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
			for (const m of list) m.uuid = THREE.MathUtils.generateUUID();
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
