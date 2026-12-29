// @ts-ignore - no bundled three type declarations (project-wide)
import * as THREE from 'three';
import { normalizeFlowPath } from './flowPathCore.js';
import { mistLight, readAirLight } from '../air/airCore.js';
import { waterRows, layerGrid, sprayFeet, sprayPuff, foamPixels, ripplePixels, lipBoulders, rnd, TILE_TIME } from './flowWaterCore.js';

// The natural look of a Flow path (LAZY: flowPaths.js loads it when a river with look "natural" is
// on screen). Layers over the path (the water, lace of foam, strands and a veil in the falls) and a spray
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

// Water shows the sky. A scene with a sky image gives it one; with a plain background it had nothing to show and was
// a grey strip. So: a small sky in the scene's own colours (above, horizon, ground), one for all rivers.
/** @type {{key: string, map: any} | null} */
let sky = null;
const SKY_W = 32, SKY_H = 32;
/** @param {any} scene @returns {any} a texture for `envMap`, null = the scene has its own */
export function skyFor(scene) {
	if (!scene || scene.environment) return null;
	/** @type {any} */
	let hemi = null;
	scene.traverseVisible((/** @type {any} */ o) => {
		if (o.isHemisphereLight && !(hemi?.intensity >= o.intensity)) hemi = o;
	});
	const plain = scene.background?.isColor ? scene.background : (scene.fog?.color ?? hemi?.color);
	if (!plain) return null;
	const k = Math.min(1.5, hemi?.intensity ?? 1);
	const above = hemi ? hemi.color.clone().multiplyScalar(k) : plain.clone(), under = hemi ? hemi.groundColor.clone().multiplyScalar(k * 0.5) : plain.clone().multiplyScalar(0.3);
	const key = [above, plain, under].map((c) => c.getHexString() + k.toFixed(2)).join();
	if (sky?.key === key) return sky.map;
	const data = new Uint16Array(SKY_W * SKY_H * 4), c = new THREE.Color();
	for (let j = 0; j < SKY_H; j++) {
		const y = ((j + 0.5) / SKY_H) * 2 - 1; // -1 straight down, 1 straight up
		if (y >= 0) c.copy(plain).lerp(above, Math.min(1, y * 1.6));
		else c.copy(plain).lerp(under, Math.min(1, -y * 5));
		for (let i = 0; i < SKY_W; i++) [c.r, c.g, c.b, 1].forEach((v, n) => (data[(j * SKY_W + i) * 4 + n] = THREE.DataUtils.toHalfFloat(v)));
	}
	const map = new THREE.DataTexture(data, SKY_W, SKY_H, THREE.RGBAFormat, THREE.HalfFloatType);
	map.mapping = THREE.EquirectangularReflectionMapping;
	map.magFilter = map.minFilter = THREE.LinearFilter;
	map.needsUpdate = true;
	sky?.map.dispose();
	sky = { key, map };
	return map;
}

/** @param {any[]} rows @param {any} spec @param {'body'|'sheet'|'foam'|'falls'|'veil'} layer */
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

/** the wet stones at the edges, all in one mesh; null = no edge, or a brook @param {any[]} rows @param {number} width */
function stonesOf(rows, width) {
	const all = lipBoulders(rows, width);
	if (!all.length) return null;
	const ball = new THREE.IcosahedronGeometry(1, 2).getAttribute('position'), n = ball.count;
	const position = new Float32Array(all.length * n * 3), v = new THREE.Vector3(), way = new THREE.Vector3(), across = new THREE.Vector3();
	all.forEach((b, k) => {
		way.fromArray(b.along);
		across.set(-way.z, 0, way.x);
		for (let i = 0; i < n; i++) {
			v.fromBufferAttribute(ball, i);
			// lumps by place, so the corners the faces share move together
			const lump = 1 + 0.2 * Math.sin(v.x * 2.7 + b.seed) * Math.sin(v.y * 3.1 + b.seed * 1.7) + 0.13 * Math.sin(v.z * 5.3 + b.seed * 0.6) + 0.08 * (rnd(Math.round(v.x * 40) + Math.round(v.y * 40) * 3 + Math.round(v.z * 40) * 7 + b.seed) - 0.5);
			const x = v.x * lump * b.size[0], y = Math.min(v.y, 0.72 + 0.1 * v.x) * lump * b.size[1], z = v.z * lump * b.size[2];
			position.set([b.p[0] + across.x * x + way.x * z, b.p[1] + y, b.p[2] + across.z * x + way.z * z], (k * n + i) * 3);
		}
	});
	const geometry = new THREE.BufferGeometry();
	geometry.setAttribute('position', new THREE.BufferAttribute(position, 3));
	geometry.computeVertexNormals();
	const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color: '#4b4036', roughness: 0.5, metalness: 0 }));
	mesh.name = 'Flow stones (visual)';
	mesh.userData.__fluidVisual = true;
	mesh.receiveShadow = mesh.castShadow = true;
	mesh.raycast = () => {};
	return mesh;
}

/** a clone scrolls on its own but shares the pixels @param {any} tex */
function scrolling(tex) {
	const t = tex.clone();
	t.needsUpdate = true;
	return t;
}

/** how many puffs a cloud has: fewer on a phone @param {number} spray @param {boolean} light */
const puffCount = (spray, light) => Math.round((light ? 14 : 34) * Math.min(1, 0.4 + spray));

const right = new THREE.Vector3(), up = new THREE.Vector3(), turned = new THREE.Quaternion(), own = new THREE.Quaternion(), lit = [1, 1, 1];

/**
 * Every cloud of one river as ONE mesh: a square per puff, turned to the camera here (so it is one draw, and
 * the Cinematic view can draw the same buffers in its effects pass: cinematic/fxCover.js, kind "spray").
 * @param {any[]} feet @param {number} each puffs per fall @param {any} map
 */
function makeSpray(feet, each, map) {
	const n = feet.length * each;
	if (!n) return null;
	const position = new THREE.BufferAttribute(new Float32Array(n * 12), 3).setUsage(THREE.DynamicDrawUsage);
	const color = new THREE.BufferAttribute(new Float32Array(n * 16).fill(1), 4).setUsage(THREE.DynamicDrawUsage);
	const uv = new Float32Array(n * 8);
	/** @type {number[]} */
	const index = [];
	for (let k = 0; k < n; k++) {
		uv.set([0, 0, 1, 0, 1, 1, 0, 1], k * 8);
		index.push(k * 4, k * 4 + 1, k * 4 + 2, k * 4, k * 4 + 2, k * 4 + 3);
	}
	const geometry = new THREE.BufferGeometry();
	geometry.setAttribute('position', position);
	geometry.setAttribute('color', color);
	geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
	geometry.setIndex(index);
	const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ map, color: '#faf9f6', vertexColors: true, transparent: true, depthWrite: false, side: THREE.DoubleSide }));
	mesh.name = 'Flow spray (visual)';
	mesh.userData.__fluidVisual = true;
	mesh.frustumCulled = false; // its corners are written every frame
	mesh.renderOrder = 11;
	mesh.raycast = () => {};
	/** the scene's light, read twice a second: spray is white by day, dark at night @type {import('../air/airCore.js').AirLight | null} */
	let light = null;
	let readAt = -1;
	return {
		mesh,
		/** @param {number} time @param {number} amount @param {any} camera @param {any} group */
		tick(time, amount, camera, group) {
			turned.identity();
			if (camera) {
				camera.getWorldQuaternion(turned);
				group.getWorldQuaternion(own);
				turned.premultiply(own.invert());
			}
			lit.fill(1);
			if (camera && group.parent) {
				if (!light || Math.abs(time - readAt) > 0.5) {
					readAt = time;
					let top = group.parent;
					while (top.parent) top = top.parent;
					light = readAirLight(top);
				}
				mistLight(light, camera.getWorldDirection(right).toArray(), lit);
				// drops are whiter and brighter than thin mist: in the plain light colour spray vanished before sunlit rock
				const grey = lit[0] * 0.3 + lit[1] * 0.55 + lit[2] * 0.15;
				for (let i = 0; i < 3; i++) lit[i] = lit[i] * 0.7 + grey * 0.3; // most of the light's own colour: grey-white looked blue in a warm evening
				// brighter, but the three together: each cut off on its own at 1.4 they all ended there, pure white, a blue patch in gold haze
				const k = Math.min(1.6, 1.4 / Math.max(lit[0], lit[1], lit[2], 0.001));
				for (let i = 0; i < 3; i++) lit[i] *= k;
			}
			right.set(1, 0, 0).applyQuaternion(turned);
			up.set(0, 1, 0).applyQuaternion(turned);
			for (let k = 0; k < n; k++) {
				const q = sprayPuff(feet[Math.floor(k / each)], k, time, amount);
				const c = (Math.cos(q.turn) * q.size) / 2, s = (Math.sin(q.turn) * q.size) / 2;
				CORNERS.forEach(([x, y], j) => {
					const a = x * c - y * s, b = x * s + y * c;
					position.setXYZ(k * 4 + j, q.p[0] + right.x * a + up.x * b, q.p[1] + right.y * a + up.y * b, q.p[2] + right.z * a + up.z * b);
					color.setXYZW(k * 4 + j, lit[0], lit[1], lit[2], q.alpha);
				});
			}
			position.needsUpdate = color.needsUpdate = true;
		}
	};
}
const CORNERS = [[-1, -1], [1, -1], [1, 1], [-1, 1]];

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

	/** @param {'body'|'sheet'|'foam'|'falls'|'veil'} layer @param {any} material @param {any} map @param {number} order */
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
	let skyAt = -1;
	const ripple = scrolling(pics.ripple), foam = scrolling(pics.foam), falls = scrolling(pics.falls);
	// 1 = a brook of 5 m, 0 = 20 m and more: with a big river's waves a small one was a sheet of white sparks
	const brook = Math.min(1, Math.max(0, (20 - spec.width) / 15));
	// not a mirror: with a smooth surface the far river turned into one flat white strip under a low sun
	const calm = { ...common, color: spec.color, roughness: 0.24, normalMap: ripple, normalScale: new THREE.Vector2(0.85 - 0.35 * brook, 0.85 - 0.35 * brook) };
	// a brook is clear, not a mirror: at a flat angle to a low sun the whole of it was one gold sheet
	const water = brook ? new THREE.MeshPhysicalMaterial({ ...calm, specularIntensity: 1 - 0.8 * brook, depthWrite: brook < 0.5 }) : new THREE.MeshStandardMaterial(calm);
	add('body', water, ripple, 8);
	// falling water writes no depth: the faded rim of one sheet cut a hard curved edge into the strands of the fall behind it
	const sheet = water.clone();
	sheet.depthWrite = false;
	add('sheet', sheet, ripple, 8);
	const over = (/** @type {number} */ n) => ({ ...common, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -n, polygonOffsetUnits: -n });
	add('foam', new THREE.MeshStandardMaterial({ ...over(2), roughness: 0.9, map: foam }), foam, 9);
	// a little light of its own: a real fall is lit through, never black on the shadow side
	/** @param {number} n @param {any} map */
	const strands = (n, map) => new THREE.MeshStandardMaterial({ ...over(n), roughness: 0.95, map, emissive: '#dfeaf2', emissiveMap: map, emissiveIntensity: 0.38 });
	add('falls', strands(3, falls), falls, 10);
	if (!opts.light) {
		const veil = scrolling(pics.falls);
		add('veil', strands(4, veil), veil, 10);
	}

	const stones = stonesOf(rows, spec.width);
	if (stones) {
		trash.push(stones.geometry, stones.material);
		group.add(stones);
	}

	const spray = spec.spray > 0 ? makeSpray(sprayFeet(rows, spec.width), puffCount(spec.spray, !!opts.light), pics.puff) : null;
	if (spray) {
		trash.push(spray.mesh.geometry, spray.mesh.material);
		group.add(spray.mesh);
	}

	return {
		group,
		/** @param {number} time seconds on the shared clock @param {any} [camera] the spray turns to it */
		tick(time, camera) {
			// v runs against the way of the water, so the picture moves down the river; only the part under
			// one picture is kept: a big number would lose its fine steps on a phone
			for (const s of scrolls) s.map.offset.y = (time / s.period) % 1;
			if (group.parent && Math.abs(time - skyAt) > 1) {
				skyAt = time;
				let top = group.parent;
				while (top.parent) top = top.parent;
				const map = skyFor(top);
				for (const m of [water, sheet]) {
					if (m.envMap === map) continue;
					m.needsUpdate = !m.envMap !== !map; // with or without: another program
					m.envMap = map;
				}
			}
			spray?.tick(time, spec.spray, camera, group);
		},
		dispose() {
			group.removeFromParent();
			for (const t of trash) t.dispose();
		}
	};
}
