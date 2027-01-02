// WORLD SOUNDS: what a thing sounds like. A tag set by hand (`userData.surface`, all parts optional: {type, version, steps: {hash, name}, hits: {hash, name},
// volume, pitch, soft, walks}) always wins, on the thing itself or on a group around it. Without one, Auto guesses: the material preset, the words in its names, how metallic it is; a painted terrain by
// the colour under the point. No store, no three.js import: a unit test and the Inspector ask the same functions.

/** the surfaces that have sounds */
export const SOUNDING = Object.freeze(['grass', 'gravel', 'wood', 'stone', 'metal', 'water', 'sand', 'snow', 'dirt', 'glass', 'fabric', 'rubber']);
/** what a person can set; Auto is no tag at all */
export const SURFACE_TYPES = Object.freeze([...SOUNDING, 'silent']);

/** a stored tag as this version reads it: a known type, or '' (= Auto) @param {any} raw @returns {string} */
export function tagOf(raw) {
	const type = raw && typeof raw === 'object' ? raw.type : undefined;
	return typeof type === 'string' && SURFACE_TYPES.includes(type) ? type : '';
}

/** the three ways a surface is made (SOURCES.md): made parts and recordings mixed, recordings only, a sound model's output */
export const VERSIONS = Object.freeze(['mixed', 'recorded', 'generated']);
const MADE_ONLY = Object.freeze(['mixed']);
/** the versions a surface has: the second six are only made (their recordings lost against that, SOURCES.md) @param {string} surface @returns {readonly string[]} */
export const versionsOf = (surface) => (SOUNDING.indexOf(surface) > 5 ? MADE_ONLY : VERSIONS);
/** what each surface plays when nobody chose: the best of the three by the listening tests (SOURCES.md) @type {Readonly<Record<string, string>>} */
export const BEST = Object.freeze({ grass: 'mixed', gravel: 'mixed', wood: 'generated', stone: 'mixed', metal: 'mixed', water: 'mixed', sand: 'mixed', snow: 'mixed', dirt: 'mixed', glass: 'mixed', fabric: 'mixed', rubber: 'mixed' });

/** the numbers of a tag: [lowest, highest, what no number means]. volume a factor, pitch in semitones, soft 0..1 @type {Readonly<Record<'volume' | 'pitch' | 'soft', readonly number[]>>} */
export const TUNES = Object.freeze({ volume: [0, 2, 1], pitch: [-12, 12, 0], soft: [0, 1, 0] });
/** the two sounds of its own a thing can have */
export const OWN_KINDS = Object.freeze(/** @type {const} */ (['steps', 'hits']));

/** a library sound named by a tag: {hash, name?}, or null @param {any} raw @returns {{hash: string, name?: string} | null} */
function fileOf(raw) {
	const hash = raw && typeof raw === 'object' ? raw.hash : '';
	if (typeof hash !== 'string' || !/^[\w-]{8,128}$/.test(hash)) return null;
	return { hash, ...(typeof raw.name === 'string' && raw.name ? { name: raw.name.slice(0, 120) } : {}) };
}

/** the library sounds a tag names @param {any} raw */
export const ownFilesOf = (raw) => /** @type {{hash: string, name?: string}[]} */ (OWN_KINDS.map((k) => fileOf(raw?.[k])).filter(Boolean));

/** a tag with only what this version knows, every number in its range and nothing that says the usual; null = none. Every write and every message goes through it.
 * @param {any} raw @returns {any} */
export function cleanTag(raw) {
	if (!raw || typeof raw !== 'object') return null;
	/** @type {any} */
	const out = {};
	const type = tagOf(raw);
	if (type) out.type = type;
	if (VERSIONS.includes(raw.version)) out.version = raw.version;
	for (const k of OWN_KINDS) {
		const file = fileOf(raw[k]);
		if (file) out[k] = file;
	}
	for (const [k, [min, max, usual]] of Object.entries(TUNES)) {
		if (typeof raw[k] !== 'number' || !Number.isFinite(raw[k])) continue;
		const n = Math.round(Math.min(max, Math.max(min, raw[k])) * 100) / 100;
		if (n !== usual) out[k] = n;
	}
	if (raw.walks === false) out.walks = false;
	return Object.keys(out).length ? out : null;
}

/** @typedef {{version: string, steps: string, hits: string, volume: number, pitch: number, soft: number}} Tuning version '' = nobody chose; steps + hits: content hashes or '' */
/** how a thing sounds: each part from the nearest tag that says it, from the thing up to its groups @param {any} object @param {any} [root] @returns {Tuning} */
export function tuningOf(object, root = null) {
	/** @type {any} */
	const out = {};
	for (let o = object; o && o !== root; o = o.parent) {
		const tag = o.userData?.surface && cleanTag(o.userData.surface);
		if (tag) for (const k in tag) out[k] ??= tag[k];
	}
	return { version: out.version ?? '', steps: out.steps?.hash ?? '', hits: out.hits?.hash ?? '', volume: out.volume ?? 1, pitch: out.pitch ?? 0, soft: out.soft ?? 0 };
}

/** the scene's own choices (`play.soundSet`), only what is not the usual; null = none: which version each surface plays, and who is not heard walking
 * @param {any} raw @returns {{versions?: Record<string, string>, quiet?: string[]} | null} */
export function cleanSoundSet(raw) {
	if (!raw || typeof raw !== 'object') return null;
	const versions = Object.fromEntries(SOUNDING.filter((s) => versionsOf(s).includes(raw.versions?.[s])).map((s) => [s, raw.versions[s]]));
	const quiet = Array.isArray(raw.quiet) ? WALKER_KINDS.filter((k) => raw.quiet.includes(k)) : [];
	const out = { ...(Object.keys(versions).length ? { versions } : {}), ...(quiet.length ? { quiet } : {}) };
	return Object.keys(out).length ? out : null;
}
/** who can be heard walking: this device's player, the other players, walking things of the scene */
export const WALKER_KINDS = Object.freeze(['self', 'players', 'creatures']);

/** the version a surface plays: the thing's own choice if the surface has it, then the scene's, then the best one @param {string} surface @param {string} own @param {any} [set] play.soundSet */
export const versionOf = (surface, own, set) => (versionsOf(surface).includes(own) && own) || set?.versions?.[surface] || BEST[surface] || 'mixed';

/** words in a name, in the order they are asked: what a thing is made of, then what is usually made of it ("Metal crate" is
 * metal, "Crate" is wood) @type {[string, RegExp][]} */
const WORDS = [
	['wood', /\b(wood|wooden|plank|planks|timber|oak|pine|birch|parquet|bamboo)\b/],
	['metal', /\b(metal|metallic|steel|iron|copper|brass|bronze|alumin(?:i)?um|chrome|gold|silver|tin)\b/],
	['glass', /\b(glass|crystal|mirror)\b/],
	['rubber', /\b(rubber|tires?|tyres?|latex)\b/],
	['fabric', /\b(fabric|cloth|carpet|rug|textile|cotton|wool|felt|velvet|leather|canvas|curtain|blanket|towel)\b/],
	['snow', /\b(snow|snowy|snowball|snowman)\b/],
	['stone', /\b(stone|sandstone|rock|concrete|marble|granite|brick|bricks|asphalt|cobble|cobblestone|ceramic)\b/],
	['water', /\b(water|pool|pond|puddle|lake|river|sea|ocean)\b/],
	['gravel', /\b(gravel|pebbles?|rubble|path)\b/],
	['sand', /\b(sand|sandy|beach|dunes?|desert)\b/],
	['dirt', /\b(dirt|soil|mud|muddy)\b/],
	['grass', /\b(grass|lawn|meadow|turf|moss|hay|leaves|terrain)\b/],
	['wood', /\b(log|crate|door)\b/],
	['metal', /\b(can|anvil|barrel|pipe)\b/],
	['stone', /\b(tile|tiles|pavement)\b/],
	['glass', /\b(window|bottle|jar|vase)\b/],
	['fabric', /\b(pillow|cushion|sofa|couch|mattress)\b/]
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
	if (max - min < 0.12 * Math.max(max, 0.2)) return min > 0.86 ? 'snow' : 'stone';
	if (g === max) return 'grass';
	if (b === max) return 'water';
	return r > 0.7 && g > 0.6 * r ? 'sand' : 'dirt'; // pale is sand, brown is earth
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
	return surfaceInWords(object?.name) || (m?.metalness > 0.6 && !m.metalnessMap ? 'metal' : m?.transmission > 0.6 ? 'glass' : '');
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
