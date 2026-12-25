// Two things three's GLTFExporter gets wrong about OUR scenes. Imports nothing.
//
// 1. It names a mesh by the uuids of its geometry and material and writes each name once. Copies of a prefab keep the
//    original's uuids, so a painted (or reshaped) copy was written as the first one of them.
// 2. A glTF node has no word for hidden, except the extension KHR_node_visibility.

const VISIBILITY = 'KHR_node_visibility';
const NOT_A_LOOK = new Set(['uuid', 'id', 'version', 'name', '_listeners', 'needsUpdate']);

/** @param {any} a @param {any} b @returns {boolean} */
function sameValue(a, b) {
	if (a === b || (a !== a && b !== b)) return true;
	if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return typeof a === 'function' && typeof b === 'function';
	if (a.isTexture || b.isTexture) return a.uuid === b.uuid && a.source?.uuid === b.source?.uuid;
	if (typeof a.equals === 'function' && a.constructor === b.constructor) return a.equals(b);
	try {
		return JSON.stringify(a) === JSON.stringify(b);
	} catch {
		return false;
	}
}
/** @param {any} a @param {any} b */
function sameLook(a, b) {
	if (a.type !== b.type) return false;
	const keys = new Set();
	for (const k in a) keys.add(k);
	for (const k in b) keys.add(k);
	for (const k of keys) if (!NOT_A_LOOK.has(k) && !sameValue(a[k], b[k])) return false;
	return true;
}
/** @param {any} a @param {any} b two buffer attributes (or none) */
function sameNumbers(a, b) {
	if (a === b) return true;
	const x = a?.data?.array ?? a?.array;
	const y = b?.data?.array ?? b?.array;
	if (!x || !y || a.itemSize !== b.itemSize || a.count !== b.count || a.offset !== b.offset || a.normalized !== b.normalized || x.length !== y.length) return false;
	if (x !== y) for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return false;
	return true;
}
/** @param {any} a @param {any} b */
function sameShape(a, b) {
	const names = Object.keys(a.attributes);
	if (names.length !== Object.keys(b.attributes).length || !sameNumbers(a.index ?? null, b.index ?? null)) return false;
	if (!names.every((n) => sameNumbers(a.attributes[n], b.attributes[n]))) return false;
	if (!sameValue(a.groups, b.groups) || !sameValue(a.drawRange, b.drawRange) || !sameValue(a.userData, b.userData)) return false;
	const morphs = Object.keys(a.morphAttributes ?? {});
	if (morphs.length !== Object.keys(b.morphAttributes ?? {}).length) return false;
	return morphs.every((n) => a.morphAttributes[n].length === b.morphAttributes[n]?.length && a.morphAttributes[n].every((/** @type {any} */ m, /** @type {number} */ i) => sameNumbers(m, b.morphAttributes[n][i])));
}

/** One name per different content: the first keeps its uuid, an equal one shares it, another one gets its own.
 * @param {(a: any, b: any) => boolean} same */
function namer(same) {
	/** @type {Map<string, {thing: any, uuid: string}[]>} */
	const taken = new Map();
	/** @type {Map<any, string>} */
	const known = new Map();
	return (/** @type {any} */ thing) => {
		const had = known.get(thing);
		if (had) return had;
		const rows = taken.get(thing.uuid) ?? [];
		if (!rows.length) taken.set(thing.uuid, rows);
		let row = rows.find((r) => same(r.thing, thing));
		if (!row) rows.push((row = { thing, uuid: rows.length ? thing.uuid + '#' + rows.length : thing.uuid }));
		known.set(thing, row.uuid);
		return row.uuid;
	};
}

/**
 * Objects that share a uuid but not their look or shape are written each as they are; equal ones still share.
 * Register it before the plugins that look a mesh up. `looks`: materials that stand in for others (exportView withLooks).
 * @template T @param {T} exporter @param {Map<any, any>} [looks] @returns {T}
 */
export function withOwnMeshes(exporter, looks) {
	/** @type {any} */ (exporter).register((/** @type {any} */ writer) => {
		const lookOf = (/** @type {any} */ m) => looks?.get(m) ?? m;
		const materialName = namer((a, b) => sameLook(lookOf(a), lookOf(b)));
		const shapeName = namer(sameShape);
		/** the name a material was written under, for a plugin that finds it again @param {any} m */
		writer.materialName = (m) => materialName(m);
		const named = (/** @type {any} */ thing, /** @type {string} */ uuid, /** @type {any} */ from) =>
			uuid === thing.uuid ? thing : Object.create(from, { uuid: { value: uuid, enumerable: true } });
		const material = (/** @type {any} */ m) => (m ? named(m, materialName(m), lookOf(m)) : m);
		const process = writer.processMeshAsync.bind(writer);
		writer.processMeshAsync = (/** @type {any} */ mesh) => {
			if (!mesh?.geometry?.attributes || !mesh.material) return process(mesh);
			const g = named(mesh.geometry, shapeName(mesh.geometry), mesh.geometry);
			const m = Array.isArray(mesh.material) ? mesh.material.map(material) : material(mesh.material);
			const own = Array.isArray(m) ? m.some((/** @type {any} */ x, /** @type {number} */ i) => x !== mesh.material[i]) : m !== mesh.material;
			if (g === mesh.geometry && !own) return process(mesh);
			const view = Object.create(mesh);
			view.geometry = g;
			view.material = m;
			return process(view);
		};
		return {};
	});
	return exporter;
}

/**
 * The reader hands every mesh that was written once the SAME geometry and material, so an edit of one copy would change
 * them all. Each gets its own again, under the shared uuid, as before: the next file still writes equal ones once.
 * @param {any} root
 */
export function ownCopies(root) {
	const used = new Set();
	const own = (/** @type {any} */ thing) => {
		if (!thing || !used.has(thing)) return (used.add(thing), thing);
		const copy = thing.clone();
		copy.uuid = thing.uuid;
		return copy;
	};
	root.traverse((/** @type {any} */ o) => {
		if (!o.isMesh && !o.isLine && !o.isPoints) return;
		o.geometry = own(o.geometry);
		o.material = Array.isArray(o.material) ? o.material.map(own) : own(o.material);
	});
}

/** A hidden object is written as hidden (use it with `onlyVisible: false`, or the writer leaves it out).
 * @template T @param {T} exporter @returns {T} */
export function withHiddenNodes(exporter) {
	/** @type {any} */ (exporter).register((/** @type {any} */ writer) => ({
		/** @param {any} object @param {any} nodeDef */
		writeNode(object, nodeDef) {
			if (object.visible !== false || !nodeDef) return;
			(nodeDef.extensions ??= {})[VISIBILITY] = { visible: false };
			writer.extensionsUsed[VISIBILITY] = true;
		}
	}));
	return exporter;
}

/** ...and read back as hidden. @template T @param {T} loader @returns {T} */
export function readHiddenNodes(loader) {
	/** @type {any} */ (loader).register((/** @type {any} */ parser) => ({
		name: 'TP_hidden_nodes',
		afterRoot: async () => {
			if (!parser.json.extensionsUsed?.includes?.(VISIBILITY)) return;
			for (const [object, at] of parser.associations)
				if (object?.isObject3D && at?.nodes !== undefined && parser.json.nodes[at.nodes]?.extensions?.[VISIBILITY]?.visible === false) object.visible = false;
		}
	}));
	return loader;
}
