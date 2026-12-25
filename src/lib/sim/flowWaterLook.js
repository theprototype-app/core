// @ts-ignore - no bundled three type declarations (project-wide)
import * as THREE from 'three';
import { normalizeFlowPath } from './flowPathCore.js';
import { waterRows, layerGrid, sprayFeet, sprayPuff, foamPixels, ripplePixels, TILE_TIME } from './flowWaterCore.js';

// The natural look of a Flow path (LAZY: flowPaths.js loads it when a river with look "natural" is
// on screen). Three layers over the path (the water, lace of foam, strands in the falls) and a spray
// cloud at the foot of each fall. ORDINARY materials with scrolling pictures, no shader of our own:
// the Cinematic view converts them by itself, and Windows has no new program to compile.
// LOCAL, never saved: it hangs next to the content like the simple surface.

/** @type {{ripple: any, foam: any, falls: any, puff: any} | null} */
let pictures = null;

/** @param {Uint8Array} data @param {number} size @param {boolean} colour */
function picture(data, size, colour) {
	const t = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
	t.wrapS = t.wrapT = THREE.RepeatWrapping;
	t.magFilter = THREE.LinearFilter;
	t.minFilter = THREE.LinearMipmapLinearFilter;
	t.generateMipmaps = true;
	t.anisotropy = 8;
	if (colour) t.colorSpace = THREE.SRGBColorSpace;
	t.needsUpdate = true;
	return t;
}

/** a soft round cloud @param {number} size */
function puffPixels(size) {
	const out = new Uint8Array(size * size * 4).fill(255);
	const lace = foamPixels('falls', size, size);
	for (let j = 0; j < size; j++)
		for (let i = 0; i < size; i++) {
			const r = Math.min(1, Math.hypot(i + 0.5 - size / 2, j + 0.5 - size / 2) / (size / 2)), k = (j * size + i) * 4 + 3;
			out[k] = 255 * (1 - r) * (1 - r) * (0.75 + (0.25 * lace[k]) / 255);
		}
	return out;
}

const shared = () =>
	(pictures ??= {
		ripple: picture(ripplePixels(256), 256, false),
		foam: picture(foamPixels('foam', 256, 256), 256, true),
		falls: picture(foamPixels('falls', 256, 256), 256, true),
		puff: picture(puffPixels(64), 64, true)
	});

/** @param {any[]} rows @param {any} spec @param {'body'|'foam'|'falls'} layer */
function geometryOf(rows, spec, layer) {
	const g = layerGrid(rows, spec, layer);
	if (!g.index.length) return null;
	const out = new THREE.BufferGeometry();
	out.setAttribute('position', new THREE.BufferAttribute(g.position, 3));
	out.setAttribute('uv', new THREE.BufferAttribute(g.uv, 2));
	out.setAttribute('color', new THREE.BufferAttribute(g.color, 4));
	out.setIndex(g.index);
	out.computeVertexNormals();
	return out;
}

/** a clone scrolls on its own but shares the pixels @param {any} tex */
function scrolling(tex) {
	const t = tex.clone();
	t.needsUpdate = true;
	return t;
}

/** how many puffs a cloud has: fewer on a phone @param {number} spray @param {boolean} light */
const puffCount = (spray, light) => Math.round((light ? 10 : 22) * Math.min(1, 0.4 + spray));

/**
 * The look of one river. `group` hangs in the scene; the caller keeps its matrix on the path.
 * @param {any} record @param {{light?: boolean}} [opts] light = a phone or headset
 */
export function createFlowWater(record, opts = {}) {
	const spec = normalizeFlowPath(record);
	const pics = shared();
	const rows = waterRows(spec);
	const group = new THREE.Group();
	group.name = 'Flow water (visual)';
	group.matrixAutoUpdate = false;
	group.userData.__fluidVisual = true;
	/** @type {{map: any, period: number}[]} */
	const scrolls = [];
	/** @type {any[]} */
	const trash = [];

	/** @param {'body'|'foam'|'falls'} layer @param {any} material @param {any} map @param {number} order */
	function add(layer, material, map, order) {
		const geometry = geometryOf(rows, spec, layer);
		trash.push(material, map);
		if (!geometry) return;
		trash.push(geometry);
		const mesh = new THREE.Mesh(geometry, material);
		mesh.name = 'Flow ' + layer + ' (visual)';
		mesh.userData.__fluidVisual = true;
		mesh.renderOrder = order;
		mesh.receiveShadow = true;
		mesh.raycast = () => {}; // the path itself is what a click finds
		group.add(mesh);
		scrolls.push({ map, period: TILE_TIME[layer] });
	}
	const common = { vertexColors: true, transparent: true, side: THREE.DoubleSide, metalness: 0 };
	const ripple = scrolling(pics.ripple), foam = scrolling(pics.foam), falls = scrolling(pics.falls);
	add('body', new THREE.MeshStandardMaterial({ ...common, color: spec.color, roughness: 0.12, normalMap: ripple, normalScale: new THREE.Vector2(0.45, 0.45) }), ripple, 8);
	const over = (/** @type {number} */ n) => ({ ...common, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -n, polygonOffsetUnits: -n });
	add('foam', new THREE.MeshStandardMaterial({ ...over(2), roughness: 0.9, map: foam }), foam, 9);
	// a little light of its own: a real fall is lit through, never black on the shadow side
	add('falls', new THREE.MeshStandardMaterial({ ...over(3), roughness: 0.95, map: falls, emissive: '#dfeaf2', emissiveMap: falls, emissiveIntensity: 0.12 }), falls, 10);

	/** @type {{foot: any, i: number, sprite: any}[]} */
	const puffs = [];
	if (spec.spray > 0)
		for (const foot of sprayFeet(rows, spec.width))
			for (let i = 0; i < puffCount(spec.spray, !!opts.light); i++) {
				const material = new THREE.SpriteMaterial({ map: pics.puff, color: '#f4f8fb', transparent: true, depthWrite: false, opacity: 0 });
				const sprite = new THREE.Sprite(material);
				sprite.name = 'Flow spray (visual)';
				sprite.userData.__fluidVisual = true;
				sprite.renderOrder = 11;
				sprite.raycast = () => {};
				trash.push(material);
				group.add(sprite);
				puffs.push({ foot, i, sprite });
			}

	return {
		group,
		/** @param {number} time seconds on the shared clock */
		tick(time) {
			// v runs against the way of the water, so the picture moves down the river; only the part under
			// one picture is kept: a big number would lose its fine steps on a phone
			for (const s of scrolls) s.map.offset.y = (time / s.period) % 1;
			for (const { foot, i, sprite } of puffs) {
				const q = sprayPuff(foot, i, time, spec.spray);
				sprite.position.set(q.p[0], q.p[1], q.p[2]);
				sprite.scale.setScalar(q.size);
				sprite.material.opacity = q.alpha;
				sprite.material.rotation = q.turn;
				sprite.visible = q.alpha > 0.004;
			}
		},
		dispose() {
			group.removeFromParent();
			for (const t of trash) t.dispose();
		}
	};
}
