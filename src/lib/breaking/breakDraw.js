// The broken thing, drawn: one mesh for all its pieces, in the thing's own axes. Standing pieces keep their numbers,
// loose ones are written where they are. No draw call per piece, and the materials' programs are the ones already in use.

import * as THREE from 'three';

/** what the inside of a broken thing looks like when nobody says @type {Record<string, {tint: number, white: number, rough: number}>} */
const INSIDE = {
	stone: { tint: 1.12, white: 0.04, rough: 0.95 },
	brick: { tint: 0.85, white: 0.12, rough: 1 },
	wood: { tint: 1, white: 0.28, rough: 0.85 },
	glass: { tint: 1, white: 0, rough: 0.12 }
};
/** @type {Map<string, any>} */
const grains = new Map();
/** the inside's grain: light and dark that tiles, made once @param {string} pattern */
function grainOf(pattern) {
	const had = grains.get(pattern);
	if (had) return had;
	const N = 128;
	const wood = pattern === 'wood';
	const cell = (/** @type {number} */ x, /** @type {number} */ y, /** @type {number} */ s) => {
		const v = Math.sin(x * 127.1 + y * 311.7 + s * 74.7) * 43758.5453;
		return v - Math.floor(v);
	};
	// value noise that comes round again after `w` by `h` cells
	const noise = (/** @type {number} */ x, /** @type {number} */ y, /** @type {number} */ w, /** @type {number} */ h) => {
		const [u, v] = [(x / N) * w, (y / N) * h];
		const [i, j] = [Math.floor(u), Math.floor(v)];
		const [f, g] = [u - i, v - j].map((t) => t * t * (3 - 2 * t));
		const at = (/** @type {number} */ a, /** @type {number} */ b) => cell((i + a) % w, (j + b) % h, w * 3 + h);
		return (at(0, 0) * (1 - f) + at(1, 0) * f) * (1 - g) + (at(0, 1) * (1 - f) + at(1, 1) * f) * g;
	};
	const data = new Uint8Array(N * N * 4);
	for (let y = 0; y < N; y++)
		for (let x = 0; x < N; x++) {
			let v = wood ? noise(x, y, 14, 2) * 0.45 + noise(x, y, 40, 3) * 0.35 + noise(x, y, 64, 12) * 0.2 : noise(x, y, 5, 5) * 0.35 + noise(x, y, 17, 17) * 0.3 + noise(x, y, 64, 64) * 0.35;
			v = wood ? 0.5 + v * 0.6 : 0.55 + v * 0.55;
			// grit in stone and brick: a few dark grains, a few bright ones
			const g = wood ? 0.5 : noise(x, y, 43, 43);
			if (g > 0.88) v *= 0.8;
			else if (g < 0.1) v *= 1.15;
			data.set([v, v, v].map((c) => Math.min(255, Math.round(c * 255))), (y * N + x) * 4);
			data[(y * N + x) * 4 + 3] = 255;
		}
	const map = new THREE.DataTexture(data, N, N);
	map.wrapS = map.wrapT = THREE.RepeatWrapping;
	map.magFilter = THREE.LinearFilter;
	map.minFilter = THREE.LinearMipmapLinearFilter;
	map.generateMipmaps = true;
	map.anisotropy = 4;
	map.colorSpace = THREE.SRGBColorSpace;
	map.needsUpdate = true;
	grains.set(pattern, map);
	return map;
}
/** the colour a picture has on the whole, or null when it cannot be read @param {any} image @returns {any} */
function meanOf(image) {
	if (!image || typeof document === 'undefined') return null;
	try {
		const c = document.createElement('canvas');
		c.width = c.height = 8;
		const g = /** @type {any} */ (c.getContext('2d', { willReadFrequently: true }));
		g.drawImage(image, 0, 0, 8, 8);
		const { data } = g.getImageData(0, 0, 8, 8);
		const sum = [0, 0, 0, 0];
		for (let i = 0; i < data.length; i++) sum[i & 3] += data[i];
		if (sum[3] < 64) return null;
		return new THREE.Color().setRGB(sum[0] / 64 / 255, sum[1] / 64 / 255, sum[2] / 64 / 255, THREE.SRGBColorSpace);
	} catch {
		return null;
	}
}
/** the colour of the outside on the whole @param {any} material */
export function skinColor(material) {
	const color = material?.color?.isColor ? material.color.clone() : new THREE.Color(0xb8b0a4);
	const seen = material?.map && meanOf(material.map.image);
	return seen ? color.multiply(seen) : color;
}
/** @param {any} material the outside's @param {import('./breakCore.js').Breakable} cfg */
export function insideMaterial(material, cfg) {
	const how = INSIDE[cfg.pattern] ?? INSIDE.stone;
	const color = new THREE.Color(0xb8b0a4);
	if (cfg.inside.startsWith('#')) color.set(cfg.inside);
	else {
		if (material?.color?.isColor) color.copy(material.color);
		// a textured outside says nothing by its (white) colour: what such a thing is usually made of
		const seen = material?.map && meanOf(material.map.image);
		if (seen) color.multiply(seen);
		else if (material?.map) color.multiply(new THREE.Color(cfg.pattern === 'wood' ? 0xb98d5a : cfg.pattern === 'brick' ? 0xa65a40 : 0x9a948a));
		color.multiplyScalar(how.tint).lerp(new THREE.Color(cfg.pattern === 'wood' ? 0xf0d9ae : 0xffffff), how.white);
	}
	// the edge of a pane is where its green shows
	if (cfg.pattern === 'glass' && !cfg.inside.startsWith('#')) color.lerp(new THREE.Color(0x4fb58e), 0.65);
	const m = new THREE.MeshStandardMaterial({ color, roughness: how.rough, metalness: 0, vertexColors: true, map: cfg.pattern === 'glass' ? null : grainOf(cfg.pattern) });
	if (material?.transparent) Object.assign(m, { transparent: true, opacity: Math.min(1, (material.opacity ?? 1) + (cfg.pattern === 'glass' ? 0.5 : 0.25)), depthWrite: material.depthWrite });
	return m;
}

/**
 * @param {import('./cutUp.js').CutMesh} mesh @param {any[]} materials one a slot, the inside last
 */
export function surfaceOf(mesh, materials) {
	const geo = new THREE.BufferGeometry();
	geo.setAttribute('position', new THREE.BufferAttribute(mesh.position.slice(), 3).setUsage(THREE.DynamicDrawUsage));
	geo.setAttribute('normal', new THREE.BufferAttribute(mesh.normal.slice(), 3).setUsage(THREE.DynamicDrawUsage));
	geo.setAttribute('uv', new THREE.BufferAttribute(mesh.uv, 2));
	geo.setAttribute('color', new THREE.BufferAttribute(mesh.color, 3));
	// no edge is chipped yet
	for (const piece of mesh.pieces) for (const [start, count] of piece.chips) geo.attributes.position.array.fill(piece.center[0], start * 3, (start + count) * 3);
	for (const [start, count, slot] of mesh.groups) geo.addGroup(start, count, slot);
	const s = new THREE.Mesh(geo, materials);
	s.name = '__brokenVisual';
	s.userData.local = true;
	s.matrixAutoUpdate = false;
	s.matrixWorldAutoUpdate = false;
	geo.boundingBox = null;
	geo.boundingSphere = new THREE.Sphere().setFromPoints([]);
	const box = new THREE.Box3().setFromArray(mesh.position);
	box.getBoundingSphere(geo.boundingSphere);
	s.userData.rest = geo.boundingSphere.clone();
	return s;
}

const _m = new THREE.Matrix4();
/**
 * Pieces where they are now.
 * @param {any} surface @param {import('./cutUp.js').CutMesh} mesh @param {import('./cutUp.js').Cut[]} pieces
 * `worn`: between which pieces the chipped edge shows.
 * @param {any} to their middle's place in the thing's axes (a Matrix4, rigid but for `size`) @param {number[]} at that middle @param {number} size 0 = gone
 * @param {(to: number) => boolean} [worn]
 */
export function writePieces(surface, mesh, pieces, to, at, size, worn) {
	const { position, normal } = surface.geometry.attributes;
	const [p, n] = [position.array, normal.array];
	const e = to.elements;
	for (const piece of pieces) {
		for (const [start, count, other] of piece.chips) if (!size || !worn?.(other)) p.fill(e[12], start * 3, (start + count) * 3);
		for (const [start, count] of size && worn ? [...piece.ranges, ...piece.chips.filter((c) => worn(c[2]))] : piece.ranges)
			for (let i = start * 3; i < (start + count) * 3; i += 3) {
				const [x, y, z] = [(mesh.position[i] - at[0]) * size, (mesh.position[i + 1] - at[1]) * size, (mesh.position[i + 2] - at[2]) * size];
				p[i] = e[0] * x + e[4] * y + e[8] * z + e[12];
				p[i + 1] = e[1] * x + e[5] * y + e[9] * z + e[13];
				p[i + 2] = e[2] * x + e[6] * y + e[10] * z + e[14];
				if (!size) continue;
				const [a, b, c] = [mesh.normal[i], mesh.normal[i + 1], mesh.normal[i + 2]];
				n[i] = e[0] * a + e[4] * b + e[8] * c;
				n[i + 1] = e[1] * a + e[5] * b + e[9] * c;
				n[i + 2] = e[2] * a + e[6] * b + e[10] * c;
			}
	}
	position.needsUpdate = normal.needsUpdate = true;
}
/** no longer there @param {any} surface @param {import('./cutUp.js').CutMesh} mesh @param {import('./cutUp.js').Cut[]} pieces */
export function hidePieces(surface, mesh, pieces) {
	if (pieces.length) writePieces(surface, mesh, pieces, _m.identity().setPosition(pieces[0].center[0], pieces[0].center[1], pieces[0].center[2]), pieces[0].center, 0);
}
