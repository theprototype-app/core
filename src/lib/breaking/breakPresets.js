// Ready-made things that break: Add, Breakable and `/create Breakable vase` (a leaf). Everyone in a session runs the same
// /create, so each stamps the same shape and settings.

import { brickGrid, random } from './fractureCore.js';

/** the outline of a pot, outside up and inside down (radius, height) */
const VASE = [[0, 0], [0.13, 0], [0.2, 0.1], [0.24, 0.24], [0.21, 0.4], [0.11, 0.52], [0.09, 0.58], [0.14, 0.66], [0.115, 0.655], [0.065, 0.58], [0.085, 0.52], [0.18, 0.39], [0.21, 0.24], [0.17, 0.11], [0.11, 0.035], [0, 0.035]];

/** boards nailed together: width, height, depth and where the middle is @type {number[][]} */
const GATE = [...Array.from({ length: 8 }, (_, i) => [0.246, 2.4 - (i % 3) * 0.012, 0.06, (i - 3.5) * 0.25, ((i % 3) * -0.012) / 2, 0.02]), ...[-0.85, 0, 0.85].map((y) => [1.96, 0.18, 0.045, 0, y, -0.0335])];
const SLATS = [-0.3, -0.1, 0.1, 0.3];
/** @type {number[][]} */
const CRATE = [
	...SLATS.flatMap((y) => [-0.385, 0.385].flatMap((d) => [[0.8, 0.185, 0.03, 0, y, d], [0.03, 0.185, 0.738, d, y, 0]])),
	...SLATS.flatMap((x) => [-0.385, 0.385].map((y) => [0.185, 0.03, 0.8, x, y * 1.04 + Math.sign(y) * 0.0146, 0])),
	...[-0.34, 0.34].flatMap((x) => [-0.34, 0.34].map((z) => [0.058, 0.76, 0.058, x, 0, z]))
];

/** @type {Record<string, {name: string, boards?: number[][], size?: number[], round?: number[], color: string, look?: any, breakable: any, mass?: number}>} */
export const BREAKABLES = {
	pane: { name: 'Glass pane', size: [2, 1.6, 0.012], color: '#e2f1f2', look: { roughness: 0.02, transparent: true, opacity: 0.2 }, breakable: { pattern: 'glass', pieces: 90, strength: 0.15, hold: 'edges', inside: 'auto', debris: 8, dust: 0.05 } },
	brick: { name: 'Brick wall', size: [3, 2.2, 0.24], color: '#a4583f', look: { roughness: 0.95 }, breakable: { pattern: 'brick', pieces: 90 } },
	stone: { name: 'Stone pillar', round: [0.35, 0.4, 3, 20], color: '#a39c90', look: { roughness: 0.9 }, breakable: { pattern: 'stone' } },
	gate: { name: 'Wooden gate', boards: GATE, color: '#8a5f3a', look: { roughness: 0.85 }, breakable: { pattern: 'wood', pieces: 70 } },
	crate: { name: 'Crate', boards: CRATE, color: '#b08550', look: { roughness: 0.85 }, breakable: { pattern: 'wood', pieces: 70, hold: 'none', strength: 0.35 }, mass: 8 },
	vase: { name: 'Vase', color: '#c2744a', look: { roughness: 0.45 }, breakable: { pattern: 'stone', pieces: 28, strength: 0.1, hold: 'none', inside: '#dba88a', debris: 12, dust: 0.25 }, mass: 1.5 }
};
/** @param {any} preset */
const own = (preset) => (typeof preset === 'string' && Object.hasOwn(BREAKABLES, preset) ? BREAKABLES[preset] : BREAKABLES.brick);

/** @param {any} THREE @param {string} preset */
export function breakableGeometry(THREE, preset) {
	const p = own(preset);
	if (p.size) return new THREE.BoxGeometry(...p.size);
	if (p.round) return new THREE.CylinderGeometry(...p.round);
	if (p.boards) {
		const made = p.boards.map(([w, h, d, x, y, z]) => new THREE.BoxGeometry(w, h, d).toNonIndexed().translate(x, y, z));
		const all = new THREE.BufferGeometry();
		for (const name of ['position', 'normal', 'uv']) all.setAttribute(name, new THREE.BufferAttribute(Float32Array.from(made.flatMap((b) => Array.from(b.attributes[name].array))), name === 'uv' ? 2 : 3));
		return all;
	}
	const g = new THREE.LatheGeometry(VASE.map(([x, y]) => new THREE.Vector2(x, y - 0.33)), 28);
	// a plain mesh: its first and last turn are one place, which the cut needs to be exact
	const at = g.attributes.position;
	const last = at.count - VASE.length;
	for (let i = 0; i < VASE.length; i++) at.setXYZ(last + i, at.getX(i), at.getY(i), at.getZ(i));
	const out = new THREE.BufferGeometry().copy(g);
	g.dispose();
	return out;
}
/** the picture of the wall, one for all of them @type {any} */
let painted = null;
/** @param {any} p */
function paint(p) {
	const { rows, cols } = brickGrid(p.size, p.breakable.pieces);
	const [W, H] = [1024, 768];
	const c = document.createElement('canvas');
	[c.width, c.height] = [W, H];
	const g = /** @type {any} */ (c.getContext('2d'));
	const rnd = random(7);
	g.fillStyle = '#b9afa2';
	g.fillRect(0, 0, W, H);
	const [w, h] = [W / cols, H / rows];
	for (let r = 0; r < rows; r++)
		for (let i = 0; i <= cols; i++) {
			const x = (i - (r % 2 ? 0.5 : 0)) * w;
			const shade = 0.78 + rnd() * 0.4;
			g.fillStyle = `rgb(${[164, 88, 63].map((v) => Math.round(Math.min(255, v * shade))).join()})`;
			g.fillRect(Math.max(0, x) + 3, H - (r + 1) * h + 3, Math.min(W, x + w) - Math.max(0, x) - 6, h - 6);
		}
	for (let i = 0; i < 9000; i++) {
		g.fillStyle = rnd() < 0.5 ? 'rgba(30,18,12,0.13)' : 'rgba(255,235,215,0.1)';
		g.fillRect(rnd() * W, rnd() * H, 1 + rnd() * 4, 1 + rnd() * 3);
	}
	return c;
}
/** joints on the front and the back of the wall, where it will come apart @param {any} THREE @param {any} object @param {any} p */
function mortar(THREE, object, p) {
	if (typeof document === 'undefined') return;
	const map = painted ? new THREE.Texture() : new THREE.CanvasTexture(paint(p));
	if (painted) map.source = painted;
	else painted = map.source;
	map.needsUpdate = true;
	map.colorSpace = THREE.SRGBColorSpace;
	map.anisotropy = 8;
	object.material.map = map;
	object.material.color.set('#ffffff');
	// its ends show the ends of the bricks
	const { uv, normal } = object.geometry.attributes;
	for (let i = 0; i < uv.count; i++) {
		if (Math.abs(normal.getX(i)) > 0.5) uv.setX(i, uv.getX(i) * 0.08);
		else if (Math.abs(normal.getY(i)) > 0.5) uv.setY(i, 1 - uv.getY(i) * 0.08);
	}
}
/** @param {any} object the mesh made for it @param {string} preset @param {any} [THREE] */
export function stampBreakable(object, preset, THREE) {
	const p = own(preset);
	object.name = p.name;
	object.material.color.set(p.color);
	Object.assign(object.material, p.look);
	object.castShadow = object.receiveShadow = true;
	object.userData.breakable = JSON.parse(JSON.stringify(p.breakable));
	if (THREE && p.breakable.pattern === 'brick') mortar(THREE, object, p);
	if (p.mass) object.userData.physics = { mode: 'dynamic', mass: p.mass, collider: 'hull' };
}
