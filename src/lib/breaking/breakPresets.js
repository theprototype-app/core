// Ready-made things that break: Add, Breakable and `/create Breakable vase` (a leaf). Everyone in a session runs the same
// /create, so each stamps the same shape and settings.

/** the outline of a pot, outside up and inside down (radius, height) */
const VASE = [[0, 0], [0.13, 0], [0.2, 0.1], [0.24, 0.24], [0.21, 0.4], [0.11, 0.52], [0.09, 0.58], [0.14, 0.66], [0.115, 0.655], [0.065, 0.58], [0.085, 0.52], [0.18, 0.39], [0.21, 0.24], [0.17, 0.11], [0.11, 0.035], [0, 0.035]];

/** @type {Record<string, {name: string, size?: number[], round?: number[], color: string, look?: any, breakable: any, mass?: number}>} */
export const BREAKABLES = {
	pane: { name: 'Glass pane', size: [2, 1.6, 0.02], color: '#d6ecef', look: { roughness: 0.05, transparent: true, opacity: 0.32 }, breakable: { pattern: 'glass', pieces: 90, strength: 0.15, hold: 'edges', inside: 'same', debris: 8, dust: 0.05 } },
	brick: { name: 'Brick wall', size: [3, 2.2, 0.24], color: '#a4583f', look: { roughness: 0.95 }, breakable: { pattern: 'brick' } },
	stone: { name: 'Stone pillar', round: [0.35, 0.4, 3, 20], color: '#a39c90', look: { roughness: 0.9 }, breakable: { pattern: 'stone' } },
	gate: { name: 'Wooden gate', size: [2, 2.4, 0.12], color: '#8a5f3a', look: { roughness: 0.85 }, breakable: { pattern: 'wood' } },
	crate: { name: 'Crate', size: [0.8, 0.8, 0.8], color: '#b08550', look: { roughness: 0.85 }, breakable: { pattern: 'wood', pieces: 30, hold: 'none', strength: 0.35 }, mass: 8 },
	vase: { name: 'Vase', color: '#c2744a', look: { roughness: 0.45 }, breakable: { pattern: 'stone', pieces: 28, strength: 0.1, hold: 'none', debris: 12, dust: 0.25 }, mass: 1.5 }
};
/** @param {any} preset */
const own = (preset) => (typeof preset === 'string' && Object.hasOwn(BREAKABLES, preset) ? BREAKABLES[preset] : BREAKABLES.brick);

/** @param {any} THREE @param {string} preset */
export function breakableGeometry(THREE, preset) {
	const p = own(preset);
	if (p.size) return new THREE.BoxGeometry(...p.size);
	if (p.round) return new THREE.CylinderGeometry(...p.round);
	const g = new THREE.LatheGeometry(VASE.map(([x, y]) => new THREE.Vector2(x, y - 0.33)), 28);
	// a plain mesh: its first and last turn are one place, which the cut needs to be exact
	const at = g.attributes.position;
	const last = at.count - VASE.length;
	for (let i = 0; i < VASE.length; i++) at.setXYZ(last + i, at.getX(i), at.getY(i), at.getZ(i));
	const out = new THREE.BufferGeometry().copy(g);
	g.dispose();
	return out;
}
/** @param {any} object the mesh made for it @param {string} preset */
export function stampBreakable(object, preset) {
	const p = own(preset);
	object.name = p.name;
	object.material.color.set(p.color);
	Object.assign(object.material, p.look);
	object.castShadow = object.receiveShadow = true;
	object.userData.breakable = JSON.parse(JSON.stringify(p.breakable));
	if (p.mass) object.userData.physics = { mode: 'dynamic', mass: p.mass, collider: 'hull' };
}
