// SKIN BESIDE A HEAD WITH HAIR. The mesh that wears hair keeps the colour of its skin when it is wet (wetShader.js, TP_HAIR), and a neck or
// a face that is a mesh of its own went dark orange beside it. So the parts of the same character that have the head's skin colour get the
// same rule. Clothes, stone, wood and a floor have another colour, or are far too big, and stay as they are.
import * as THREE from 'three';
import { hairOf } from '../hair/hairCore.js';

/** so far apart, a channel of 0..1 as seen on the screen, two colours are the same skin */
const NEAR = 0.1;
/** the share of a part's points that must have that colour, and of a head's own points (it has eyes and a mouth) */
const MOST = 0.8, HEAD_MOST = 0.6;
/** a body is this many times as big as its head at most: more is ground */
const BIGGEST = 8;
const POINTS = 160;
const PX = 64;

/** a picture's pixels, small @type {WeakMap<any, { data: ArrayLike<number> } | null>} */
const pictures = new WeakMap();
/** @param {any} map @returns {{ data: ArrayLike<number> } | null} null: it cannot be read (packed for the graphics card, or not there yet) */
function pixelsOf(map) {
	const image = map.image;
	if (!image || map.isCompressedTexture || !(image.width > 0)) return null;
	if (!pictures.has(image)) {
		let got = null;
		try {
			const canvas = document.createElement('canvas');
			canvas.width = canvas.height = PX;
			const c = /** @type {CanvasRenderingContext2D} */ (canvas.getContext('2d', { willReadFrequently: true }));
			c.drawImage(image, 0, 0, PX, PX);
			got = c.getImageData(0, 0, PX, PX);
		} catch {
			// not ours to read: the part stays as it is
		}
		pictures.set(image, got);
	}
	return pictures.get(image) ?? null;
}

/** @type {WeakMap<any, { key: string, list: number[][] | null }>} */
const known = new WeakMap();
const [uv, tone, texel] = [new THREE.Vector2(), new THREE.Color(), new THREE.Color()];
/** The dry colours of a mesh at some of its points, as seen on the screen. @param {any} mesh @param {(map: any) => { data: ArrayLike<number> } | null} [read]
 * @returns {number[][] | null} null: nobody can say */
export function coloursOf(mesh, read = pixelsOf) {
	const m = mesh.material;
	if (!m?.color || Array.isArray(m) || m.vertexColors || m.sheen > 0 || m.metalness > 0.5) return null;
	const seen = () => tone.clone().convertLinearToSRGB().toArray();
	if (!m.map) return tone.copy(m.color), [seen()];
	const at = mesh.geometry?.attributes?.[m.map.channel ? 'uv' + m.map.channel : 'uv'];
	const pixels = at && read(m.map);
	if (!pixels) return null;
	const key = [mesh.geometry.uuid, m.map.uuid, m.map.version, m.color.getHex()].join();
	const had = known.get(mesh);
	if (had?.key === key) return had.list;
	m.map.updateMatrix();
	const list = [];
	for (let i = 0, step = Math.max(1, Math.floor(at.count / POINTS)); i < at.count; i += step) {
		m.map.transformUv(uv.fromBufferAttribute(at, i));
		const place = (/** @type {number} */ v) => Math.min(PX - 1, Math.max(0, Math.floor(v * PX)));
		const p = (place(uv.y) * PX + place(uv.x)) * 4;
		texel.setRGB(pixels.data[p] / 255, pixels.data[p + 1] / 255, pixels.data[p + 2] / 255, THREE.SRGBColorSpace);
		tone.copy(m.color).multiply(texel);
		list.push(seen());
	}
	known.set(mesh, { key, list });
	return list;
}

/** the share of these colours that is this one @param {number[][]} list @param {number[]} one */
const share = (list, one) => list.filter((c) => c.every((v, k) => Math.abs(v - one[k]) <= NEAR)).length / list.length;

/** the skin's colour on a head @param {number[][] | null} list @returns {number[] | null} */
function skinOf(list) {
	if (!list?.length) return null;
	const middle = [0, 1, 2].map((k) => list.map((c) => c[k]).sort((a, b) => a - b)[list.length >> 1]);
	return share(list, middle) >= HEAD_MOST ? middle : null;
}

/** @param {any} mesh */
function sizeOf(mesh) {
	if (!mesh.geometry.boundingSphere) mesh.geometry.computeBoundingSphere();
	return (mesh.geometry.boundingSphere?.radius ?? 0) * mesh.matrixWorld.getMaxScaleOnAxis();
}

/** The meshes that are bare skin beside a head with hair, without the head. @param {any} group objectsGroup: what lies in it by itself is nobody's part
 * @param {(map: any) => { data: ArrayLike<number> } | null} [read] @returns {Set<any>} */
export function skinParts(group, read = pixelsOf) {
	const found = new Set();
	for (const one of group?.children ?? []) {
		/** @type {any[]} */
		const heads = [];
		const rest = /** @type {any[]} */ ([]);
		const walk = (/** @type {any} */ o, /** @type {boolean} */ hair) => {
			hair ||= !!o.userData?.hair && !!hairOf(o.userData.hair);
			if (o.isMesh && o.geometry?.attributes?.position && o.material) (hair ? heads : rest).push(o);
			for (const c of o.children) walk(c, hair);
		};
		walk(one, false);
		if (!heads.length || !rest.length) continue;
		const skins = heads.map((h) => ({ skin: skinOf(coloursOf(h, read)), size: sizeOf(h) })).filter((s) => s.skin);
		if (!skins.length) continue;
		for (const o of rest) {
			const list = coloursOf(o, read);
			if (list?.length && skins.some((s) => sizeOf(o) <= s.size * BIGGEST && share(list, /** @type {number[]} */ (s.skin)) >= MOST)) found.add(o);
		}
	}
	return found;
}
