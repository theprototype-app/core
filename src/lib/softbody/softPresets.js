// Ready-made cloths and ropes: Add, Cloth and `/create Cloth flag` (a leaf). Everyone in a session runs the same
// /create, so each stamps the same settings. `tilt` 1 = lying flat.

/** @type {Record<string, {name: string, size: number[], tilt?: number, tri?: boolean, color: string, cloth: any}>} */
export const CLOTH_PRESETS = {
	flag: { name: 'Flag', size: [1.8, 1.1], color: '#c8372d', cloth: { fabric: 'silk', pin: 'left', detail: 3 } },
	curtain: { name: 'Curtain', size: [2, 2.2], color: '#8d3b4a', cloth: { fabric: 'cotton', pin: 'top', gather: 0.5, weight: 0.6, wind: 0.1, detail: 2, self: true } },
	awning: { name: 'Awning', size: [2.4, 1.4], tilt: 0.75, color: '#e0c48a', cloth: { fabric: 'canvas', pin: 'corners' } },
	cape: { name: 'Cape', size: [1, 1.3], color: '#4b2e6b', cloth: { fabric: 'cotton', pin: 'top', gather: 0.45, weight: 0.35, wind: 0.35 } },
	tablecloth: { name: 'Tablecloth', size: [1.8, 1.8], tilt: 1, color: '#f1ece0', cloth: { fabric: 'cotton', pin: 'none', stiff: 0.02, weight: 0.5, wind: 0.05, detail: 3, self: true } },
	sail: { name: 'Sail', size: [2.2, 3.2], tri: true, color: '#efe6d2', cloth: { fabric: 'canvas', pin: 'left', weight: 0.2, stiff: 0.6, stretch: 0, detail: 3 } },
	banner: { name: 'Banner', size: [0.8, 2], color: '#2d5fa8', cloth: { fabric: 'cotton', pin: 'top', weight: 0.4, wind: 0.35 } }
};
/** @type {Record<string, {name: string, color: string, metal?: boolean, rope: any}>} */
export const ROPE_PRESETS = {
	rope: { name: 'Rope', color: '#b08d57', rope: { style: 'rope', radius: 0.025, length: 3, b: { at: [2.5, 0, 0] } } },
	hanging: { name: 'Hanging rope', color: '#b08d57', rope: { style: 'rope', radius: 0.025, length: 2.5 } },
	chain: { name: 'Chain', color: '#8a8f98', metal: true, rope: { style: 'chain', radius: 0.018, length: 3, b: { at: [2.5, 0, 0] } } },
	cable: { name: 'Cable', color: '#23262b', rope: { style: 'cable', radius: 0.012, length: 4.2, still: true, b: { at: [4, 0, 0] } } }
};

/** the names an AI makes them by (create_objects primitive), to the /create that does it. Short on purpose (the tool's
 * size is capped): the other presets are these with a field set. @type {Record<string, string>} */
export const SOFT_KINDS = {
	...Object.fromEntries(['flag', 'curtain', 'cape', 'tablecloth', 'sail'].map((k) => [CLOTH_PRESETS[k].name, '/create Cloth ' + k])),
	Rope: '/create Rope rope',
	Chain: '/create Rope chain',
	Cable: '/create Rope cable'
};
/** @param {any} raw */
export const softCommandOf = (raw) => (typeof raw === 'string' ? (Object.entries(SOFT_KINDS).find(([k]) => k.toLowerCase() === raw.trim().toLowerCase())?.[1] ?? null) : null);

const own = (/** @type {any} */ table, /** @type {any} */ k) => (typeof k === 'string' && Object.hasOwn(table, k) ? table[k] : null);

/** a cloth's flat mesh @param {any} THREE @param {string} preset */
export function clothGeometry(THREE, preset) {
	const p = own(CLOTH_PRESETS, preset) ?? CLOTH_PRESETS.banner;
	const [w, h] = p.size;
	const g = new THREE.PlaneGeometry(w, h);
	if (p.tri) {
		// a sail: up the mast on the left, out along the boom
		g.setAttribute('position', new THREE.Float32BufferAttribute([-w / 2, h / 2, 0, -w / 2, -h / 2, 0, w / 2, -h / 2, 0], 3));
		g.setAttribute('normal', new THREE.Float32BufferAttribute([0, 0, 1, 0, 0, 1, 0, 0, 1], 3));
		g.setAttribute('uv', new THREE.Float32BufferAttribute([0, 1, 0, 0, 1, 0], 2));
		g.setIndex([0, 1, 2]);
	}
	if (p.tilt) g.rotateX((-Math.PI / 2) * p.tilt);
	// a plain mesh: a PlaneGeometry would be sent and saved as its two numbers, without the tilt or the cut
	const out = new THREE.BufferGeometry().copy(g);
	g.dispose();
	return out;
}
/** @param {any} object the mesh made for it @param {'Cloth' | 'Rope'} what @param {string} preset @param {any} THREE */
export function stampSoft(object, what, preset, THREE) {
	const cloth = what === 'Cloth';
	const p = cloth ? (own(CLOTH_PRESETS, preset) ?? CLOTH_PRESETS.banner) : (own(ROPE_PRESETS, preset) ?? ROPE_PRESETS.rope);
	object.name = p.name;
	object.material.color.set(p.color);
	if (p.metal) Object.assign(object.material, { metalness: 0.9, roughness: 0.4 });
	object.castShadow = object.receiveShadow = true;
	if (!cloth) {
		object.userData.rope = JSON.parse(JSON.stringify(p.rope));
		return;
	}
	object.material.side = THREE.DoubleSide;
	object.userData.cloth = { ...p.cloth };
	if (p.tri) {
		const [w, h] = p.size;
		object.userData.cloth.points = [[w / 2, -h / 2, 0]];
	}
}
