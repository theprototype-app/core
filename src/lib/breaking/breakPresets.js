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
	pane: { name: 'Glass pane', size: [2, 1.6, 0.012], color: '#e2f1f2', look: { roughness: 0.02, transparent: true, opacity: 0.14 }, breakable: { pattern: 'glass', pieces: 90, strength: 0.15, hold: 'edges', inside: 'auto', debris: 8, dust: 0.05 } },
	brick: { name: 'Brick wall', size: [3, 2.2, 0.24], color: '#a4583f', look: { roughness: 0.95 }, breakable: { pattern: 'brick', pieces: 90 } },
	stone: { name: 'Stone pillar', round: [0.35, 0.4, 3, 20], color: '#a39c90', look: { roughness: 0.9 }, breakable: { pattern: 'stone' } },
	gate: { name: 'Wooden gate', boards: GATE, color: '#8a5f3a', look: { roughness: 0.85 }, breakable: { pattern: 'wood', pieces: 70 } },
	crate: { name: 'Crate', boards: CRATE, color: '#b08550', look: { roughness: 0.85 }, breakable: { pattern: 'wood', pieces: 70, hold: 'none', strength: 0.35 }, mass: 8 },
	vase: { name: 'Vase', color: '#c2744a', look: { roughness: 0.45 }, breakable: { pattern: 'stone', pieces: 28, strength: 0.1, hold: 'none', inside: '#e6cdb4', debris: 12, dust: 0.25 }, mass: 1.5 }
};
/** @param {any} preset */
const own = (preset) => (typeof preset === 'string' && Object.hasOwn(BREAKABLES, preset) ? BREAKABLES[preset] : BREAKABLES.brick);

/** @param {any} THREE @param {string} preset */
export function breakableGeometry(THREE, preset) {
	const p = own(preset);
	if (p.size) return new THREE.BoxGeometry(...p.size);
	if (p.round) return new THREE.CylinderGeometry(...p.round);
	if (p.boards) {
		const made = p.boards.map(([w, h, d, x, y, z], b) => {
			const box = new THREE.BoxGeometry(w, h, d).toNonIndexed();
			// the picture's grain runs along each board, and each has a part of the picture of its own
			const { position, normal, uv } = box.attributes;
			const long = [w, h, d].indexOf(Math.max(w, h, d));
			for (let i = 0; i < uv.count; i++) {
				const at = [position.getX(i), position.getY(i), position.getZ(i)];
				const face = [normal.getX(i), normal.getY(i), normal.getZ(i)].findIndex((v) => Math.abs(v) > 0.5);
				const [a, c] = [0, 1, 2].filter((k) => k !== face);
				const [u, v] = a === long ? [c, a] : [a, c];
				uv.setXY(i, at[u] * 1.2 + b * 0.381 + face * 0.17, at[v] * 0.45 + b * 0.618);
			}
			return box.translate(x, y, z);
		});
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
/** the pictures, one a kind for all things of it @type {Map<string, any>} */
const painted = new Map();
/** weathered stone, or planed wood with its grain up the picture: both tile @param {boolean} wood */
function skin(wood) {
	const N = 512;
	const c = document.createElement('canvas');
	c.width = c.height = N;
	const g = /** @type {any} */ (c.getContext('2d'));
	const rnd = random(wood ? 11 : 5);
	g.fillStyle = wood ? '#d6cfc4' : '#e9e6df';
	g.fillRect(0, 0, N, N);
	/** the same mark on every side it runs over @param {number} x @param {number} y @param {number} far @param {(x: number, y: number) => void} one */
	const round = (x, y, far, one) => {
		for (const dx of [-N, 0, N]) for (const dy of [-N, 0, N]) if (x + dx > -far && x + dx < N + far && y + dy > -far && y + dy < N + far) one(x + dx, y + dy);
	};
	if (wood) {
		for (let i = 0; i < 900; i++) {
			const [x, y, l] = [rnd() * N, rnd() * N, 60 + rnd() * 380];
			const bend = (rnd() - 0.5) * 7;
			g.strokeStyle = rnd() < 0.62 ? `rgba(58,34,16,${(0.05 + rnd() * 0.2).toFixed(2)})` : `rgba(255,246,226,${(0.05 + rnd() * 0.16).toFixed(2)})`;
			g.lineWidth = 0.5 + rnd() ** 3 * 4;
			round(x, y, N, (px, py) => {
				g.beginPath();
				g.moveTo(px, py);
				g.quadraticCurveTo(px + bend, py + l / 2, px, py + l);
				g.stroke();
			});
		}
		for (let i = 0; i < 5; i++) {
			const [x, y, r] = [rnd() * N, rnd() * N, 5 + rnd() * 7];
			for (let k = 5; k >= 0; k--)
				round(x, y, 60, (px, py) => {
					g.strokeStyle = 'rgba(50,28,12,0.3)';
					g.fillStyle = 'rgba(64,36,16,0.3)';
					g.lineWidth = 1.2;
					g.beginPath();
					g.ellipse(px, py, r * (0.4 + k * 0.28), r * (0.7 + k * 0.75), 0, 0, 7);
					if (k) g.stroke();
					else g.fill();
				});
		}
		return c;
	}
	for (let i = 0; i < 260; i++) {
		const [x, y, r] = [rnd() * N, rnd() * N, 14 + rnd() ** 2 * 80];
		const tone = rnd() < 0.55 ? '74,66,54' : '255,250,238';
		round(x, y, r, (px, py) => {
			const f = g.createRadialGradient(px, py, 0, px, py, r);
			f.addColorStop(0, `rgba(${tone},0.1)`);
			f.addColorStop(1, `rgba(${tone},0)`);
			g.fillStyle = f;
			g.fillRect(px - r, py - r, r * 2, r * 2);
		});
	}
	// pits with a lit lower lip, and grit
	for (let i = 0; i < 900; i++) {
		const [x, y, r] = [rnd() * N, rnd() * N, 0.5 + rnd() ** 5 * 2.6];
		round(x, y, 12, (px, py) => {
			g.fillStyle = 'rgba(255,252,244,0.3)';
			g.beginPath();
			g.ellipse(px, py + r * 0.35, r * (0.85 + (i % 5) * 0.15), r, i, 0, 7);
			g.fill();
			g.fillStyle = 'rgba(58,50,40,0.36)';
			g.beginPath();
			g.ellipse(px, py, r * (0.8 + (i % 5) * 0.15), r * 0.9, i, 0, 7);
			g.fill();
		});
	}
	for (let i = 0; i < 7000; i++) {
		g.fillStyle = rnd() < 0.5 ? 'rgba(50,44,36,0.13)' : 'rgba(255,252,244,0.15)';
		g.fillRect(rnd() * N, rnd() * N, 1 + rnd() * 2, 1 + rnd() * 2);
	}
	return c;
}
/** @param {any} THREE @param {any} object @param {string} kind @param {() => any} make @param {number[]} [times] */
function dressIn(THREE, object, kind, make, times) {
	if (typeof document === 'undefined') return false;
	const had = painted.get(kind);
	const map = had ? new THREE.Texture() : new THREE.CanvasTexture(make());
	if (had) map.source = had;
	else painted.set(kind, map.source);
	map.needsUpdate = true;
	map.colorSpace = THREE.SRGBColorSpace;
	map.anisotropy = 8;
	map.wrapS = map.wrapT = THREE.RepeatWrapping;
	if (times) map.repeat.set(times[0], times[1]);
	object.material.map = map;
	return true;
}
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
	if (!dressIn(THREE, object, 'brick', () => paint(p))) return;
	object.material.color.set('#ffffff');
	// its ends show the ends of the bricks
	const { uv, normal } = object.geometry.attributes;
	for (let i = 0; i < uv.count; i++) {
		if (Math.abs(normal.getX(i)) > 0.5) uv.setX(i, uv.getX(i) * 0.08);
		else if (Math.abs(normal.getY(i)) > 0.5) uv.setY(i, 1 - uv.getY(i) * 0.08);
	}
}
/** the joints of a wall of stone blocks over the weathered stone @param {number[]} size @param {number} pieces */
function blocks(size, pieces) {
	const { rows, cols } = brickGrid(size, pieces);
	const c = document.createElement('canvas');
	const [W, H] = [(c.width = 1024), (c.height = 768)];
	const g = /** @type {any} */ (c.getContext('2d'));
	const stone = skin(false);
	for (let x = 0; x < W; x += 512) for (let y = 0; y < H; y += 512) g.drawImage(stone, x, y);
	const rnd = random(9);
	const [w, h] = [W / cols, H / rows];
	for (let r = 0; r < rows; r++)
		for (let i = 0; i <= cols; i++) {
			const x = (i - (r % 2 ? 0.5 : 0)) * w;
			const y = H - (r + 1) * h;
			g.fillStyle = rnd() < 0.5 ? `rgba(70,58,42,${(rnd() * 0.26).toFixed(2)})` : `rgba(255,248,230,${(rnd() * 0.2).toFixed(2)})`;
			g.fillRect(x, y, w, h);
			// a dark joint, and the light on the edge under it
			g.fillStyle = 'rgba(48,40,30,0.62)';
			g.fillRect(x, y, w, 2.5);
			g.fillRect(x, y, 2.5, h);
			g.fillStyle = 'rgba(255,250,236,0.3)';
			g.fillRect(x + 2.5, y + 2.5, w - 2.5, 1.5);
		}
	return c;
}
/**
 * A picture on a thing that breaks: stone, wood (its grain up), or the joints of a wall of blocks where that comes apart.
 * @param {any} THREE @param {any} root one that stands on its own @param {string} kind stone | wood | blocks
 */
export function paintSkin(THREE, root, kind) {
	root.updateMatrixWorld(true);
	const back = root.matrixWorld.clone().invert();
	const box = new THREE.Box3().setFromObject(root).applyMatrix4(back);
	const size = box.getSize(new THREE.Vector3());
	const p = new THREE.Vector3();
	const n = new THREE.Vector3();
	root.traverse((/** @type {any} */ mesh) => {
		if (!mesh.isMesh) return;
		const to = back.clone().multiply(mesh.matrixWorld);
		const turn = new THREE.Matrix3().getNormalMatrix(to);
		const { position, normal, uv } = mesh.geometry.attributes;
		const round = mesh.geometry.type === 'CylinderGeometry';
		for (let i = 0; i < uv.count; i++) {
			p.fromBufferAttribute(position, i).applyMatrix4(to);
			n.fromBufferAttribute(normal, i).applyMatrix3(turn);
			const [x, y, z] = [Math.abs(n.x), Math.abs(n.y), Math.abs(n.z)];
			if (kind === 'blocks') uv.setXY(i, ((x > 0.7 ? p.z : p.x) - box.min.x) / size.x, ((y > 0.7 ? p.z : p.y) - box.min.y) / size.y);
			else if (round && y < 0.7) uv.setXY(i, uv.getX(i) * 4, p.y / 2);
			else uv.setXY(i, (x > 0.7 ? p.z : p.x) / 2, (y > 0.7 ? p.z : p.y) / 2);
		}
		uv.needsUpdate = true;
		const pieces = root.userData.breakable?.pieces ?? 90;
		dressIn(THREE, mesh, kind === 'blocks' ? 'blocks' + size.toArray().map((/** @type {number} */ v) => v.toFixed(2)) + pieces : kind, () => (kind === 'blocks' ? blocks(size.toArray(), pieces) : skin(kind === 'wood')));
		mesh.material.needsUpdate = true;
	});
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
	if (THREE && (p.boards || p.round)) dressIn(THREE, object, p.boards ? 'wood' : 'stone', () => skin(!!p.boards), p.round && [2, 2.5]);
	if (p.mass) object.userData.physics = { mode: 'dynamic', mass: p.mass, collider: 'hull' };
}
