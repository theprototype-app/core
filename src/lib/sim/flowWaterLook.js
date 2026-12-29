// @ts-ignore - no bundled three type declarations (project-wide)
import * as THREE from 'three';
import { normalizeFlowPath } from './flowPathCore.js';
import { mistLight, readAirLight } from '../air/airCore.js';
import { waterRows, layerGrid, wetGrid, bankStones, collars, standing, edgeSpray, sprayFeet, sprayPuff, foamPixels, ripplePixels, lipBoulders, rnd, TILE_TIME } from './flowWaterCore.js';

// The natural look of a Flow path (LAZY: flowPaths.js loads it when a river with look "natural" is
// on screen). Layers over the path (the water, lace of foam, strands and a veil in the falls) and a spray
// cloud at the foot of each fall. ORDINARY materials with scrolling pictures, no shader of our own:
// the Cinematic view converts them by itself, and Windows has no new program to compile.
// LOCAL, never saved: it hangs next to the content like the simple surface.

/** @type {{ripple: any, foam: any, falls: any, lumps: any, puff: any} | null} */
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

/** soft lumps, 0..1 @param {number} x @param {number} y @param {number} n cells */
function lump(x, y, n) {
	const i = Math.floor(x * n), j = Math.floor(y * n), fx = x * n - i, fy = y * n - j, u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
	const at = (/** @type {number} */ a, /** @type {number} */ b) => rnd(a * 7.3 + b * 31.7 + n);
	return (at(i, j) * (1 - u) + at(i + 1, j) * u) * (1 - v) + (at(i, j + 1) * (1 - u) + at(i + 1, j + 1) * u) * v;
}

/** a cloud torn at its edge: a round soft one was seen as a ball @param {number} size */
function puffPixels(size) {
	const out = new Uint8Array(size * size * 4).fill(255);
	const lace = foamPixels('foam', size, size);
	for (let j = 0; j < size; j++)
		for (let i = 0; i < size; i++) {
			const r = Math.min(1, Math.hypot(i + 0.5 - size / 2, j + 0.5 - size / 2) / (size / 2)), k = (j * size + i) * 4 + 3;
			const x = i / size, y = j / size, n = 0.5 * lump(x, y, 4) + 0.3 * lump(x, y, 9) + 0.2 * lump(x, y, 18);
			const body = Math.min(1, Math.max(0, (1 - r - (n - 0.45) * 0.95) * 1.7)), rim = Math.min(1, (1 - r) * 5);
			out[k] = 255 * body * body * rim * (0.55 + 0.3 * (1 - n) + (0.15 * lace[k]) / 255);
		}
	return out;
}

const shared = () =>
	(pictures ??= {
		ripple: picture(ripplePixels(256), 256, false),
		foam: picture(foamPixels('foam', 256, 256), 256, true),
		falls: picture(foamPixels('falls', 256, 256), 256, true),
		lumps: picture(foamPixels('lumps', 256, 256), 256, true),
		puff: picture(puffPixels(128), 128, true)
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

/** the wet ground along both banks, dark and a little shiny @param {any[]} rows @param {any} spec */
function wetOf(rows, spec) {
	const g = wetGrid(rows, spec);
	const geometry = new THREE.BufferGeometry();
	geometry.setAttribute('position', new THREE.BufferAttribute(g.position, 3));
	geometry.setAttribute('color', new THREE.BufferAttribute(g.color, 4));
	geometry.setIndex(g.index);
	geometry.computeVertexNormals();
	const mesh = new THREE.Mesh(geometry, new THREE.MeshPhysicalMaterial({ color: '#17120d', roughness: 0.8, specularIntensity: 0.12, metalness: 0, vertexColors: true, transparent: true, depthWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 }));
	return visual(mesh, 'wet', 7);
}

/** @param {any} mesh @param {string} name @param {number} order */
function visual(mesh, name, order) {
	mesh.name = 'Flow ' + name + ' (visual)';
	mesh.userData.__fluidVisual = true;
	mesh.renderOrder = order;
	mesh.receiveShadow = true;
	mesh.raycast = () => {}; // the path itself is what a click finds
	return mesh;
}

/** a ball whose faces share their corners, so a stone is round and not cut from paper @param {number} detail */
function ballOf(detail) {
	const from = new THREE.IcosahedronGeometry(1, detail).getAttribute('position');
	/** @type {number[]} */
	const points = [];
	/** @type {number[]} */
	const index = [];
	/** @type {Map<string, number>} */
	const seen = new Map();
	for (let i = 0; i < from.count; i++) {
		const at = [from.getX(i), from.getY(i), from.getZ(i)], key = at.map((v) => Math.round(v * 1e4)).join();
		let k = seen.get(key);
		if (k === undefined) {
			seen.set(key, (k = points.length / 3));
			points.push(...at);
		}
		index.push(k);
	}
	return { points, index };
}

/** the stones at the edges and along the banks, all in one mesh; null = none @param {any[]} rows @param {number} width @param {any} grain a normal picture */
function stonesOf(rows, width, grain) {
	/** @type {number[]} */
	const position = [];
	/** @type {number[]} */
	const uv = [];
	/** @type {number[]} */
	const color = [];
	/** @type {number[]} */
	const index = [];
	/** @param {import('./flowWaterCore.js').RiverStone[]} all @param {number} detail */
	const lay = (all, detail) => {
		if (!all.length) return;
		const ball = ballOf(detail), n = ball.points.length / 3;
		for (const b of all) {
			const first = position.length / 3, [ax, , az] = b.along, s = b.seed, high = Math.max(b.size[1], 0.01);
			for (let i = 0; i < n; i++) {
				const [x, y, z] = ball.points.slice(i * 3, i * 3 + 3);
				// big lumps, then smaller ones, then a few flat faces where it broke
				let r = 1 + 0.17 * Math.sin(x * 2.7 + s) * Math.sin(y * 3.1 + s * 1.7) + 0.1 * Math.sin(z * 5.3 + s * 0.6 + x * 2) + 0.045 * Math.sin(x * 11 + s) * Math.sin(z * 9 + y * 7 + s * 2.1);
				for (let q = 0; q < 5; q++) {
					const w = rnd(s + q * 3.1) * 6.283, up = rnd(s + q * 5.7) * 1.1 - 0.1, flat = Math.sqrt(1 - Math.min(1, up * up));
					const to = x * Math.cos(w) * flat + y * up + z * Math.sin(w) * flat;
					if (to * r > 0.8) r = 0.8 / to;
				}
				const px = x * r * b.size[0], py = y * r * b.size[1], pz = z * r * b.size[2];
				position.push(b.p[0] - az * px + ax * pz, b.p[1] + py, b.p[2] + ax * px + az * pz);
				// three slanted directions at once: from no side is the grain pulled into stripes
				uv.push((px * 0.8 + pz * 0.55 + py * 0.35 + s) * 0.3, (py * 0.8 - pz * 0.6 + px * 0.4) * 0.45);
				// dark and wet up to a splash line that is no straight one, dry and lighter above
				const over = (b.p[1] + py - b.level) / high + 0.12 * Math.sin(x * 5 + s) + 0.08 * Math.sin(z * 9 + s);
				const dry = Math.min(1, Math.max(0, (over - 0.12) / 0.3)), tone = (0.3 + 0.7 * dry) * (0.86 + 0.2 * rnd(s + 2) + 0.12 * Math.sin(x * 6 + z * 8 + y * 5 + s));
				color.push(tone, tone, tone);
			}
			// across, up, along is a left-handed set: without the turn one looks into the stones from outside
			for (let k = 0; k < ball.index.length; k += 3) index.push(first + ball.index[k], first + ball.index[k + 2], first + ball.index[k + 1]);
		}
	};
	lay(lipBoulders(rows, width), 4);
	lay(bankStones(rows, width), 2);
	if (!index.length) return null;
	const geometry = new THREE.BufferGeometry();
	geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(position), 3));
	geometry.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(uv), 2));
	geometry.setAttribute('color', new THREE.BufferAttribute(new Float32Array(color), 3));
	geometry.setIndex(index);
	geometry.computeVertexNormals();
	const mesh = visual(new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color: '#5a5048', roughness: 0.7, metalness: 0, vertexColors: true, normalMap: grain, normalScale: new THREE.Vector2(0.8, 0.8) })), 'stones', 0);
	mesh.castShadow = true;
	return mesh;
}

/** a clone scrolls on its own but shares the pixels @param {any} tex */
function scrolling(tex) {
	const t = tex.clone();
	t.needsUpdate = true;
	return t;
}

/** how many puffs a cloud has: fewer on a phone @param {number} spray @param {boolean} light */
const puffCount = (spray, light) => Math.round((light ? 15 : 42) * Math.min(1, 0.4 + spray));

const right = new THREE.Vector3(), up = new THREE.Vector3(), turned = new THREE.Quaternion(), own = new THREE.Quaternion(), lit = [1, 1, 1];

/**
 * Every cloud of one river as ONE mesh: a square per puff, turned to the camera here (so it is one draw, and
 * the Cinematic view can draw the same buffers in its effects pass: cinematic/fxCover.js, kind "spray").
 * @param {any[]} feet @param {number} each puffs per fall @param {any[]} edges the small ones, a few puffs each @param {any} map
 */
function makeSpray(feet, each, edges, map) {
	const of = [...feet.flatMap((f) => Array(each).fill(f)), ...edges.flatMap((f) => Array(Math.ceil(each / 5)).fill(f))];
	const n = of.length;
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
				const q = sprayPuff(of[k], k, time, amount), foot = of[k].p[1];
				const c = (Math.cos(q.turn) * q.size) / 2, s = (Math.sin(q.turn) * q.size) / 2;
				CORNERS.forEach(([x, y], j) => {
					const a = x * c - y * s, b = x * s + y * c;
					const high = q.p[1] + right.y * a + up.y * b;
					position.setXYZ(k * 4 + j, q.p[0] + right.x * a + up.x * b, high, q.p[2] + right.z * a + up.z * b);
					// thin where it reaches into the ground: no hard line where the two meet
					color.setXYZW(k * 4 + j, lit[0], lit[1], lit[2], q.alpha * Math.min(1, Math.max(0, 0.7 + (high - foot) / (q.size * 0.4))));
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
		visual(mesh, layer, order);
		group.add(mesh);
		scrolls.push({ map, period: TILE_TIME[layer] });
	}
	const common = { vertexColors: true, transparent: true, side: THREE.DoubleSide, metalness: 0 };
	let skyAt = -1;
	const ripple = scrolling(pics.ripple), foam = scrolling(pics.foam), falls = scrolling(pics.falls);
	// 1 = a brook of 5 m, 0 = 20 m and more: with a big river's waves a small one was a sheet of white sparks
	const brook = Math.min(1, Math.max(0, (20 - spec.width) / 15));
	// not a mirror: with a smooth surface the far river turned into one flat white strip under a low sun
	const calm = { ...common, color: spec.color, roughness: 0.25, normalMap: ripple, normalScale: new THREE.Vector2(0.62 - 0.24 * brook, 0.62 - 0.24 * brook) };
	// a brook is clear, not a mirror: at a flat angle to a low sun the whole of it was one gold sheet
	const water = new THREE.MeshPhysicalMaterial({ ...calm, specularIntensity: 0.52 - 0.32 * brook, depthWrite: brook < 0.5 });
	add('body', water, ripple, 8);
	// falling water writes no depth: the faded rim of one sheet cut a hard curved edge into the strands of the fall behind it
	const sheet = water.clone();
	sheet.depthWrite = false;
	sheet.specularIntensity *= 0.35;
	sheet.envMapIntensity = 0.4; // clear green water bends over the edge, it does not mirror the pale sky
	add('sheet', sheet, ripple, 8);
	const over = (/** @type {number} */ n) => ({ ...common, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -n, polygonOffsetUnits: -n });
	const white = new THREE.MeshStandardMaterial({ ...over(2), color: '#fff4e4', roughness: 1, map: foam, emissive: '#ffeed8', emissiveMap: foam, emissiveIntensity: 0.2 });
	add('foam', white, foam, 9);
	// a little light of its own: a real fall is lit through, never black on the shadow side
	/** @param {number} n @param {any} map */
	const strands = (n, map) => new THREE.MeshStandardMaterial({ ...over(n), roughness: 0.95, map, emissive: '#dfeaf2', emissiveMap: map, emissiveIntensity: 0.38 });
	add('falls', strands(3, falls), falls, 10);
	if (!opts.light) {
		const veil = scrolling(pics.lumps);
		add('veil', strands(4, veil), veil, 10);
	}

	// the wet strip is a thing of real rivers, not of a brook one can step over
	const beside = [spec.width < 5 ? null : wetOf(rows, spec), stonesOf(rows, spec.width, pics.ripple)];
	for (const mesh of beside) {
		if (!mesh) continue;
		trash.push(mesh.geometry, mesh.material);
		group.add(mesh);
	}

	const spray = spec.spray > 0 ? makeSpray(sprayFeet(rows, spec.width), puffCount(spec.spray, !!opts.light), edgeSpray(rows, spec.width), pics.puff) : null;
	if (spray) {
		trash.push(spray.mesh.geometry, spray.mesh.material);
		group.add(spray.mesh);
	}

	/** what of the scene stands in the water, looked for once, in small pieces: a rock then has a waterline too @type {Generator<void, void> | null} */
	let search = spec.width >= 5 && spec.foam > 0 ? lookFor() : null;
	function* lookFor() {
		const found = standing(rows, spec.width), v = new THREE.Vector3(), to = new THREE.Matrix4(), back = new THREE.Matrix4();
		/** @type {any[]} */
		const meshes = [];
		/** @param {any} o */
		const gather = (o) => {
			if (o.userData?.__fluidVisual || o.visible === false) return;
			if (o.isMesh && !o.isSkinnedMesh && !o.isInstancedMesh && !o.userData?.flowPath && o.geometry?.getAttribute?.('position')) meshes.push(o);
			o.children.forEach(gather);
		};
		group.parent?.children.forEach(gather);
		let left = 3e6;
		for (const o of meshes) {
			if (!o.parent) continue; // deleted meanwhile
			const p = o.geometry.getAttribute('position');
			if ((left -= p.count) < 0) return;
			to.multiplyMatrices(back.copy(group.matrixWorld).invert(), o.matrixWorld);
			// a plain box has corners only, metres apart: walk along its edges too
			if (p.count < 3000) {
				const ix = o.geometry.index, n = ix ? ix.count : p.count, a = new THREE.Vector3(), b = new THREE.Vector3();
				for (let i = 0; i < n; i++) {
					const j = i % 3 === 2 ? i - 2 : i + 1;
					if (j >= n) break;
					a.fromBufferAttribute(p, ix ? ix.getX(i) : i).applyMatrix4(to);
					b.fromBufferAttribute(p, ix ? ix.getX(j) : j).applyMatrix4(to);
					const steps = Math.min(40, Math.ceil(a.distanceTo(b) / 0.8));
					for (let q = 1; q < steps; q++) {
						v.lerpVectors(a, b, q / steps);
						found.add(v.x, v.y, v.z);
					}
					if (i % 256 === 255) yield;
				}
			}
			for (let i = 0; i < p.count; i++) {
				v.fromBufferAttribute(p, i).applyMatrix4(to);
				found.add(v.x, v.y, v.z);
				if (i % 4096 === 4095) yield;
			}
			yield;
		}
		const stand = found.found();
		if (!stand.length) return;
		const g = collars(rows, spec.width, stand, spec.foam), geometry = new THREE.BufferGeometry();
		geometry.setAttribute('position', new THREE.BufferAttribute(g.position, 3));
		geometry.setAttribute('uv', new THREE.BufferAttribute(g.uv, 2));
		geometry.setAttribute('color', new THREE.BufferAttribute(g.color, 4));
		geometry.setIndex(g.index);
		geometry.computeVertexNormals();
		trash.push(geometry);
		group.add(visual(new THREE.Mesh(geometry, white), 'collars', 9));
	}
	let ticks = 0;

	return {
		group,
		/** @param {number} time seconds on the shared clock @param {any} [camera] the spray turns to it */
		tick(time, camera) {
			// v runs against the way of the water, so the picture moves down the river; only the part under
			// one picture is kept: a big number would lose its fine steps on a phone
			// after a second, when the scene is there: at most 2 ms a frame
			if (search && group.parent && ++ticks > 60) {
				const until = performance.now() + 2;
				do if (search.next().done) search = null;
				while (search && performance.now() < until);
			}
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
