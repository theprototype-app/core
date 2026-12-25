// WORLD SOUNDS: what a thing sounds like. A tag set by hand (`userData.surface = {type, sound?: {hash, name}}`) always wins, on the thing itself or on a
// group around it. Without one, Auto guesses: the material preset, the words in its names, how metallic it is; a painted terrain by
// the colour under the point. No store, no three.js import: a unit test and the Inspector ask the same functions.

/** the six surfaces that have sounds */
export const SOUNDING = Object.freeze(['grass', 'gravel', 'wood', 'stone', 'metal', 'water']);
/** what a person can set; Auto is no tag at all */
export const SURFACE_TYPES = Object.freeze([...SOUNDING, 'silent']);

/** a stored tag as this version reads it: a known type, or '' (= Auto) @param {any} raw @returns {string} */
export function tagOf(raw) {
	const type = raw && typeof raw === 'object' ? raw.type : undefined;
	return typeof type === 'string' && SURFACE_TYPES.includes(type) ? type : '';
}

/** a sound of its own on the tag: the content hash of a library file, or '' @param {any} raw @returns {string} */
export function ownSoundOf(raw) {
	const hash = raw && typeof raw === 'object' && raw.sound && typeof raw.sound === 'object' ? raw.sound.hash : '';
	return typeof hash === 'string' && /^[\w-]{8,128}$/.test(hash) ? hash : '';
}
/** a tag with only what this version knows, or null = none @param {string} type @param {any} raw a tag to take the own sound from */
export function tagWith(type, raw) {
	const hash = ownSoundOf(raw);
	if (!type && !hash) return null;
	return { ...(type ? { type } : {}), ...(hash ? { sound: { hash, ...(raw.sound.name ? { name: String(raw.sound.name).slice(0, 120) } : {}) } } : {}) };
}
/** the nearest own sound from a thing up to its group @param {any} object @param {any} [root] @returns {string} */
export function ownSoundOn(object, root = null) {
	for (let o = object; o && o !== root; o = o.parent) {
		const hash = ownSoundOf(o.userData?.surface);
		if (hash) return hash;
	}
	return '';
}

/** words in a name, in the order they are asked: what a thing is made of, then what is usually made of it ("Metal crate" is
 * metal, "Crate" is wood) @type {[string, RegExp][]} */
const WORDS = [
	['wood', /\b(wood|wooden|plank|planks|timber|oak|pine|birch|parquet|bamboo)\b/],
	['metal', /\b(metal|metallic|steel|iron|copper|brass|bronze|alumin(?:i)?um|chrome|gold|silver|tin)\b/],
	['stone', /\b(stone|rock|concrete|marble|granite|brick|bricks|asphalt|cobble|cobblestone|ceramic)\b/],
	['water', /\b(water|pool|pond|puddle|lake|river|sea|ocean)\b/],
	['gravel', /\b(gravel|pebbles?|rubble|dirt|soil|mud|sand|path)\b/],
	['grass', /\b(grass|lawn|meadow|turf|moss|hay|leaves|terrain)\b/],
	['wood', /\b(log|crate|door)\b/],
	['metal', /\b(can|anvil|barrel|pipe)\b/],
	['stone', /\b(tile|tiles|pavement)\b/]
];

/** @param {any} name @returns {string} */
export function surfaceInWords(name) {
	if (typeof name !== 'string' || !name) return '';
	// "OakCrate_02" and "stone-floor" read as words
	const words = name.slice(0, 120).replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[^A-Za-z]+/g, ' ').toLowerCase();
	return WORDS.find(([, re]) => re.test(words))?.[0] ?? '';
}

/** what a ground of this colour is (terrain layers have a colour, not a name) @param {number} r @param {number} g @param {number} b 0..1, as seen @returns {string} */
export function surfaceOfColor(r, g, b) {
	const max = Math.max(r, g, b);
	const min = Math.min(r, g, b);
	if (max - min < 0.12 * Math.max(max, 0.2)) return 'stone';
	if (g === max) return 'grass';
	return b === max ? 'water' : 'gravel';
}

/** @param {any} object @returns {any} its first material */
const materialOf = (object) => (Array.isArray(object?.material) ? object.material[0] : object?.material);

/** what the look and the names of ONE object say, '' = nothing @param {any} object @param {any} [touched] the material under the point @returns {string} */
function looksLike(object, touched) {
	const m = touched ?? materialOf(object);
	if (m) {
		const said = surfaceInWords(m.userData?.materialPreset) || surfaceInWords(m.name);
		if (said) return said;
	}
	return surfaceInWords(object?.name) || (m && m.metalness > 0.6 && !m.metalnessMap ? 'metal' : '');
}

/** the kind of ground a painted terrain has at a world point: runtime.js hands this in, so nothing here loads the terrain
 * @typedef {(object: any, point: {x: number, y: number, z: number} | null) => string} GroundAt */

/**
 * The surface of a thing. `''` = nothing says what it is: the caller picks (a floor sounds of stone, a loose thing of wood).
 * @param {any} object the thing touched, or a part of it @param {any} [root] stop above this (the objects group)
 * @param {{point?: {x: number, y: number, z: number} | null, groundAt?: GroundAt, material?: any}} [how] material: the one under the point, on a mesh with several
 * @returns {string} one of SURFACE_TYPES, or ''
 */
export function surfaceOf(object, root = null, { point = null, groundAt, material } = {}) {
	for (let o = object; o && o !== root; o = o.parent) {
		const tag = tagOf(o.userData?.surface);
		if (tag) return tag;
	}
	for (let o = object; o && o !== root; o = o.parent) {
		if (o.userData?.water) return 'water';
		if (o.userData?.terrain) {
			const ground = groundAt?.(o, point);
			if (ground) return ground;
		}
		const said = looksLike(o, o === object ? material : undefined);
		if (said) return said;
	}
	// a model: its first mesh that says something speaks for it
	/** @type {string} */
	let inside = '';
	let asked = 0;
	object?.traverse?.((/** @type {any} */ o) => {
		if (inside || o === object || !o.isMesh || asked++ > 24) return;
		inside = tagOf(o.userData?.surface) || looksLike(o);
	});
	return inside;
}
