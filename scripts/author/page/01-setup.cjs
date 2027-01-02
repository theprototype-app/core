// In-page section "setup" of the author build. It runs INSIDE the app page: index.cjs sends its
// source text there, so it may use only its own locals and the shared bag `c` (no require, no outer names).
module.exports = async function sectionSetup(c) {
	const { humanTextKeys, d } = c;
	// 24-A A3: the module-scope Set does not cross into the page — it arrives as a list
	const humanText = new Set(humanTextKeys);
	const s = window.__tp?.test.v1;
	const T = s.THREE;
	if (!d.keepScene) s.commandsHandler.sceneCommand('/clear all');
	// 30c: KIT pieces name a pack item; resolve each to its file path through the pack's
	// own item list (default.json) on PACKS_BASE, once per pack, before anything builds
	/** @type {Record<string, Record<string, string>>} */
	const kitFiles = {};
	// 33-scenes: the item rows too — a row with a `behavior` (a door, a chest, a lever:
	// contract P2) is an ANIMATED piece, placed through the Explorer's own import path
	/** @type {Record<string, Record<string, any>>} */
	const kitRows = {};
	/** @param {any[]} list @param {Set<string>} sink */
	const kitPacks = (list, sink) => {
		for (const o of list ?? []) {
			if (o.type === 'kit') sink.add(o.pack);
			if (o.children) kitPacks(o.children, sink);
		}
		return sink;
	};
	for (const pack of kitPacks(d.objects, new Set())) {
		const base = String(s.packs.PACKS_BASE).replace(/\/+$/, '');
		const res = await fetch(base + '/' + pack + '/default.json');
		if (!res.ok) throw new Error('kit: pack "' + pack + '" is not served at ' + base + ' (HTTP ' + res.status + ')');
		kitFiles[pack] = {};
		kitRows[pack] = {};
		for (const row of await res.json()) {
			const file = row?.variants?.['glTF-Binary'];
			if (row?.name && file) kitFiles[pack][row.name] = pack + '/' + row.name + '/glTF-Binary/' + file;
			if (row?.name) kitRows[pack][row.name] = row;
		}
	}
	/** @type {any} */
	let group;
	s.objectsGroup.subscribe((g) => (group = g))();
	/** @param {number} n */
	const hex = (n) => '#' + Number(n).toString(16).padStart(6, '0');
	// 30 author-kit: material fields only MeshPhysicalMaterial has (a def using any of
	// them gets one), the directional lights whose shadow frustum is fitted once the
	// whole scene is built, and the animation presets applied once objects have uuids
	const PHYSICAL_KEYS = ['clearcoat', 'clearcoatRoughness', 'transmission', 'thickness', 'ior', 'sheen', 'sheenColor', 'sheenRoughness', 'iridescence', 'specularIntensity'];
	/** @type {any[]} */ const fitShadows = [];
	/** @type {{object: any, anim: any}[]} */ const animQueue = [];
	Object.assign(c, { humanText, s, T, kitFiles, kitRows, kitPacks, group, hex, PHYSICAL_KEYS, fitShadows, animQueue });
};
