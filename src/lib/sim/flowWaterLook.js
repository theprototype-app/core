// @ts-ignore - no bundled three type declarations (project-wide)
import * as THREE from 'three';
import { normalizeFlowPath } from './flowPathCore.js';
import { mistLight, readAirLight } from '../air/airCore.js';
import { SKEW, wallBehind, waterRows, layerGrid, wetGrid, solidRows, leanBack, bankStones, collars, standing, groundUnder, lieOn, meet, inside, behind, driftPixels, edgeSpray, sprayFeet, sprayPuff, foamPixels, reliefPixels, ripplePixels, lipBoulders, rnd, TILE_TIME } from './flowWaterCore.js';

// The natural look of a Flow path (LAZY: flowPaths.js loads it when a river with look "natural" is
// on screen). Layers over the path (the water, lace of foam, strands and a veil in the falls) and a spray
// cloud at the foot of each fall. ORDINARY materials with scrolling pictures, no shader of our own:
// the Cinematic view converts them by itself, and Windows has no new program to compile.
// LOCAL, never saved: it hangs next to the content like the simple surface.

/** @type {{ripple: any, foam: any, falls: any, lumps: any, relief: any, boil: any, boiled: any, puff: any, tone: any, rip: any, mask: any} | null} */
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

/** four clouds in one picture, each torn in its own way and none of them round: one soft round one was seen as a ball @param {number} size */
function puffPixels(size) {
	const out = new Uint8Array(size * size * 4).fill(255), half = size / 2;
	for (let q = 0; q < 4; q++)
		for (let j = 0; j < half; j++)
			for (let i = 0; i < half; i++) {
				const x = i / half, y = j / half, o = q * 3.7;
				// the place itself is pushed about: arms and bays instead of a rim
				const wx = 0.6 * (lump(x + o, y, 3) - 0.5) + 0.3 * (lump(x + o, y, 7) - 0.5), wy = 0.6 * (lump(x + o + 9, y, 3) - 0.5) + 0.3 * (lump(x + o + 9, y, 7) - 0.5);
				const r = Math.hypot(x - 0.5 + wx * 0.55, (y - 0.5 + wy * 0.55) * (1.15 + 0.2 * (q % 2))) * 2;
				const n = 0.45 * lump(x + wx * 0.3 + o, y, 5) + 0.3 * lump(x + o, y + wy * 0.3, 11) + 0.25 * lump(x + o, y, 23);
				const rim = Math.min(1, Math.min(x, y, 1 - x, 1 - y) * 7), body = Math.max(0, 1 - r) ** 1.3;
				out[(((q >> 1) * half + j) * size + (q & 1) * half + i) * 4 + 3] = 255 * Math.min(1, body * (0.25 + 1.5 * Math.max(0, n - 0.22))) * rim;
			}
	return out;
}

const shared = () => {
	if (pictures) return pictures;
	const lumps = foamPixels('lumps', 256, 256), boil = foamPixels('boil', 256, 256);
	return (pictures = {
		ripple: picture(ripplePixels(256), 256, false),
		foam: picture(foamPixels('foam', 256, 256), 256, true),
		falls: picture(foamPixels('falls', 256, 256), 256, true),
		lumps: picture(lumps, 256, true),
		relief: picture(reliefPixels(lumps, 256, 1.6), 256, false),
		boil: picture(boil, 256, true),
		boiled: picture(reliefPixels(boil, 256, 1.8), 256, false),
		puff: picture(puffPixels(256), 256, true),
		tone: picture(driftPixels('tone', 128), 128, false),
		rip: picture(driftPixels('rip', 128), 128, false),
		mask: picture(driftPixels('mask', 128), 128, false)
	});
};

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

/** @param {any[]} rows @param {any} spec @param {'body'|'sheet'|'foam'|'falls'|'veil'|'boil'} layer @param {boolean} [slow] @param {boolean} [solid] only the course that carries depth, or only the rest @param {boolean} [back] a falling sheet that leans into its rock, see leanBack */
function geometryOf(rows, spec, layer, slow, solid, back) {
	const g = layerGrid(rows, spec, layer, slow);
	if (!g.index.length) return null;
	if (back) leanBack(g, rows);
	const out = new THREE.BufferGeometry();
	out.setAttribute('position', new THREE.BufferAttribute(g.position, 3));
	out.setAttribute('uv', new THREE.BufferAttribute(g.uv, 2));
	out.setAttribute('color', new THREE.BufferAttribute(g.color, 4));
	out.setIndex(g.index);
	out.computeVertexNormals();
	if (solid !== undefined) {
		// taken apart after the normals are known: no seam between the two
		// (leaned back it is inside the rock from the middle of the fall on: not drawn there)
		const own = solidRows(rows, spec).map((v, i) => v && !(back && rows[i].fall > 0.3 && rows[i].low > 0.55)), part = [];
		for (let i = 0; i < g.index.length; i += 3) if ((own[Math.floor(Math.min(g.index[i], g.index[i + 1], g.index[i + 2]) / g.n)] ?? false) === solid) part.push(g.index[i], g.index[i + 1], g.index[i + 2]);
		if (!part.length) return out.dispose(), null;
		out.setIndex(part);
	}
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
	const mesh = new THREE.Mesh(geometry, new THREE.MeshPhysicalMaterial({ color: '#17120d', roughness: 0.8, specularIntensity: 0.12, metalness: 0, vertexColors: true, transparent: true, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 }));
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
	/** @param {import('./flowWaterCore.js').RiverStone[]} all @param {number} detail @param {number} [wet] 1 = in the spray of an edge, never dry */
	const lay = (all, detail, wet = 0) => {
		if (!all.length) return;
		const ball = ballOf(detail), n = ball.points.length / 3;
		for (const b of all) {
			const first = position.length / 3, [ax, , az] = b.along, s = b.seed, high = Math.max(b.size[1], 0.01);
			for (let i = 0; i < n; i++) {
				const [x, y, z] = ball.points.slice(i * 3, i * 3 + 3);
				// big lumps, then smaller ones, then a few flat faces where it broke
				let r = 1 + 0.2 * Math.sin(x * 2.7 + s) * Math.sin(y * 3.1 + s * 1.7) + 0.1 * Math.sin(z * 5.3 + s * 0.6 + x * 2) + 0.045 * Math.sin(x * 11 + s) * Math.sin(z * 9 + y * 7 + s * 2.1);
				for (let q = 0; q < 11; q++) {
					const w = rnd(s + q * 3.1) * 6.283, up = rnd(s + q * 5.7) * 1.1 - 0.1, flat = Math.sqrt(1 - Math.min(1, up * up));
					const to = x * Math.cos(w) * flat + y * up + z * Math.sin(w) * flat;
					const cut = 0.7 + 0.2 * rnd(s + q * 2.3);
					if (to * r > cut) r = cut / to;
				}
				const px = x * r * b.size[0], py = y * r * b.size[1], pz = z * r * b.size[2];
				position.push(b.p[0] - az * px + ax * pz, b.p[1] + py, b.p[2] + ax * px + az * pz);
				// three slanted directions at once: from no side is the grain pulled into stripes
				uv.push((px * 0.8 + pz * 0.55 + py * 0.35 + s) * 0.3, (py * 0.8 - pz * 0.6 + px * 0.4) * 0.45);
				// dark and wet up to a splash line that is no straight one, dry and lighter above
				const over = (b.p[1] + py - b.level) / high + 0.12 * Math.sin(x * 5 + s) + 0.08 * Math.sin(z * 9 + s);
				const dry = Math.min(1, Math.max(0, (over - 0.12) / 0.3)), tone = (0.3 + (0.7 - 0.38 * wet) * dry) * (0.86 + 0.2 * rnd(s + 2) + 0.12 * Math.sin(x * 6 + z * 8 + y * 5 + s));
				color.push(tone, tone, tone);
			}
			// across, up, along is a left-handed set: without the turn one looks into the stones from outside
			for (let k = 0; k < ball.index.length; k += 3) index.push(first + ball.index[k], first + ball.index[k + 2], first + ball.index[k + 1]);
		}
	};
	lay(lipBoulders(rows, width), 4, 1);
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

/** falling water runs this much faster than it really would: from far off a true 25 m/s looks like slow motion. Its holes keep up with it, else a clump melted on its way */
const FALLING = 2.2;
/** how many puffs a cloud has: fewer on a phone @param {number} spray @param {boolean} light */
const puffCount = (spray, light) => Math.round((light ? 18 : 82) * Math.min(1, 0.4 + spray));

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
		const a = (k % 2) / 2, b = (Math.floor(k / 2) % 2) / 2;
		uv.set([a, b, a + 0.5, b, a + 0.5, b + 0.5, a, b + 0.5], k * 8);
		index.push(k * 4, k * 4 + 1, k * 4 + 2, k * 4, k * 4 + 2, k * 4 + 3);
	}
	const geometry = new THREE.BufferGeometry();
	geometry.setAttribute('position', position);
	geometry.setAttribute('color', color);
	geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
	geometry.setIndex(index);
	const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ map, color: '#faf9f6', vertexColors: true, transparent: true, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true }));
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
				const c = Math.cos(q.turn) / 2, s = Math.sin(q.turn) / 2, wide = q.size * (0.85 + 0.6 * rnd(k + 0.7)), tall = q.size * (0.75 + 0.4 * rnd(k + 5.1));
				const tone = q.white * Math.min(1, 0.88 + 0.2 * rnd(k * 1.9 + 0.4)); // the splash is white, the cloud behind it greyer: all alike they were one flat wall
				CORNERS.forEach(([x, y], j) => {
					const a = x * wide * c - y * tall * s, b = x * wide * s + y * tall * c;
					const high = q.p[1] + right.y * a + up.y * b;
					position.setXYZ(k * 4 + j, q.p[0] + right.x * a + up.x * b, high, q.p[2] + right.z * a + up.z * b);
					// thin where it reaches into the ground: no hard line where the two meet
					color.setXYZW(k * 4 + j, lit[0] * tone * (0.93 + 0.07 * y), lit[1] * tone * (0.93 + 0.07 * y), lit[2] * tone * (0.93 + 0.07 * y), q.alpha * Math.min(1, Math.max(0, 0.7 + (high - foot) / (q.size * 0.4))));
				});
			}
			position.needsUpdate = color.needsUpdate = true;
		}
	};
}
const CORNERS = [[-1, -1], [1, -1], [1, 1], [-1, 1]];

/** metres from p to the line a to b, seen from above @param {number[]} p @param {number[]} a @param {number[]} b */
function beside(p, a, b) {
	const x = b[0] - a[0], z = b[2] - a[2], t = Math.min(1, Math.max(0, ((p[0] - a[0]) * x + (p[2] - a[2]) * z) / (x * x + z * z || 1)));
	return Math.hypot(p[0] - a[0] - x * t, p[2] - a[2] - z * t);
}

/** the one river that looks at the scene right now: thirteen at once would be thirteen times the work in a frame @type {any} */
let looking = null;

/** the rows each river has now, and whether it has come to rest on its ground: a stream that runs into it needs its real height @type {WeakMap<object, {rows: any[], done: boolean}>} */
const live = new WeakMap();

/**
 * The look of one river. `group` hangs in the scene; the caller keeps its matrix on the path.
 * @param {any} record @param {{light?: boolean}} [opts] light = a phone or headset
 */
export function createFlowWater(record, opts = {}) {
	/** @type {any} */
	let spec = { ...normalizeFlowPath(record), light: !!opts.light };
	const pics = shared();
	const rows = waterRows(spec), mine = { rows, done: spec.width < 3 };
	live.set(record, mine);
	const group = new THREE.Group();
	group.name = 'Flow water (visual)';
	group.matrixAutoUpdate = false;
	group.userData.__fluidVisual = true;
	/** @type {{map: any, period: number, along: number, pace: number, drift: number, skew: number}[]} */
	const scrolls = [];
	/** @type {any[]} */
	const trash = [];
	/** @type {{name: string, layer: 'body'|'sheet'|'foam'|'falls'|'veil'|'boil', slow: boolean | undefined, material: any, order: number, solid?: boolean, back?: boolean}[]} */
	const layers = [];

	/** @param {string} name @param {'body'|'sheet'|'foam'|'falls'|'veil'|'boil'} layer @param {any} material @param {number} order @param {boolean} [slow] */
	const add = (name, layer, material, order, slow) => {
		if (!trash.includes(material)) trash.push(material); // two layers may share one
		layers.push({ name, layer, slow, material, order });
	};
	/** a picture that runs with the water. along, wide = how often it repeats against the first picture, pace = its speed against the water's
	 * @param {any} from @param {keyof typeof TILE_TIME} layer @param {number} [along] @param {number} [wide] @param {number} [pace] @param {number} [drift] sideways, turns a second */
	const running = (from, layer, along = 1, wide = 1, pace = 1, drift = 0) => {
		const map = scrolling(from), period = TILE_TIME[layer], skew = SKEW[layer];
		map.repeat.set(wide, along);
		trash.push(map);
		scrolls.push({ map, period, along, pace, drift, skew });
		return map;
	};
	// one pass: else three draws a see-through sheet twice, backs then fronts, and looks its program up again each time. That
	// was more than half of what the water cost, for the same picture
	const common = { vertexColors: true, transparent: true, side: THREE.DoubleSide, forceSinglePass: true, metalness: 0 };
	let skyAt = -1;
	/** what is white by itself: a camera and an eye take most of a warm light's colour out of it, else a fall at sunset was beige like its rock @type {{material: any, own: any}[]} */
	const whites = [];
	const balanced = (/** @type {any} */ material) => (whites.push({ material, own: material.color.clone() }), material);
	// 1 = a brook of 5 m, 0 = 20 m and more: with a big river's waves a small one was a sheet of white sparks
	const brook = Math.min(1, Math.max(0, (20 - spec.width) / 15));
	// not a mirror: with a smooth surface the far river turned into one flat white strip under a low sun
	const calm = (/** @type {number} */ way) => ({
		...common,
		color: new THREE.Color(spec.color).multiplyScalar(1.15),
		roughness: 0.35,
		normalMap: running(pics.ripple, 'body', 1, 1, way),
		normalScale: new THREE.Vector2(0.62 - 0.24 * brook, 0.62 - 0.24 * brook),
		// light and dark, dull and bright wander over the waves at speeds of their own: one picture alone was seen coming round every 2.4 seconds
		map: running(pics.tone, 'body', 0.39, 0.37, way * 0.8, 0.007),
		roughnessMap: running(pics.tone, 'body', 0.73, 0.61, way * 1.17, -0.011)
	});
	// a brook is clear, not a mirror: at a flat angle to a low sun the whole of it was one gold sheet
	const water = new THREE.MeshPhysicalMaterial({ ...calm(1), specularIntensity: 0.52 - 0.32 * brook, depthWrite: brook < 0.5 });
	// a real river is slow at its banks: there the same layers once more, at about half the speed
	const banks = spec.width >= 10 && !opts.light;
	add('body', 'body', water, 8, banks ? false : undefined);
	// falling water writes no depth: the faded rim of one sheet cut a hard curved edge into the strands of the fall behind it
	const sheet = water.clone();
	sheet.depthWrite = false;
	sheet.specularIntensity *= 0.35;
	sheet.envMapIntensity = 0.4; // clear green water bends over the edge, it does not mirror the pale sky
	add('sheet', 'sheet', sheet, 8);
	balanced(sheet);
	/** the same surface with depth, for a river that must not have any where it ends @type {any} */
	let solid = null;
	const over = (/** @type {number} */ n) => ({ ...common, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -n, polygonOffsetUnits: -n });
	// foam under a second picture that moves a little slower and to the side: pieces of it open and close on their way. Nearly the same pace: holes that lag far behind look like foam that blinks in its place
	const foamOf = () => {
		const map = running(pics.foam, 'foam');
		return balanced(new THREE.MeshStandardMaterial({ ...over(2), color: '#fff4e4', roughness: 1, map, alphaMap: running(pics.mask, 'foam', 0.55, 0.9, 0.95, 0.004), emissive: '#ffeed8', emissiveMap: map, emissiveIntensity: 0.2 }));
	};
	const white = foamOf();
	add('foam', 'foam', white, 9, banks ? false : undefined);
	if (banks) {
		add('banks', 'body', water, 8, true);
		add('froth', 'foam', white, 9, true);
	}
	// a little light of its own: a real fall is lit through, never black on the shadow side
	/** @param {number} n @param {any} map @param {any} alphaMap */
	const strands = (n, map, alphaMap, glow = 0.3) => balanced(new THREE.MeshStandardMaterial({ ...over(n), color: '#f4f6fa', roughness: 0.95, map, alphaMap, emissive: '#e2eaf4', emissiveMap: map, emissiveIntensity: glow }));
	add('falls', 'falls', strands(3, running(pics.falls, 'falls', 1, 1, FALLING), opts.light ? running(pics.tone, 'falls', 0.6, 0.7, FALLING * 0.92, 0.017) : running(pics.rip, 'falls', 0.33, 0.7, FALLING * 0.95, 0.017)), 10);
	// two pictures of one thing run together: the clumps and their light and shade
	const raised = (/** @type {any} */ material, /** @type {any} */ relief, /** @type {'veil'|'boil'} */ layer) => {
		material.normalMap = running(relief, layer, 1, 1, layer === 'veil' ? FALLING : 1);
		material.normalScale.set(1.1, 1.1);
		return material;
	};
	// a phone draws neither: there the strands and the sheet stay whole to the foot (spec.light)
	if (!opts.light) add('veil', 'veil', raised(strands(4, running(pics.lumps, 'veil', 1, 1, FALLING), running(pics.rip, 'veil', 0.39, 0.5, FALLING * 0.95, 0.019), 0.32), pics.relief, 'veil'), 10);
	if (!opts.light) add('boil', 'boil', raised(strands(3, running(pics.boil, 'boil'), running(pics.mask, 'boil', 0.4, 0.45, 0.7, 0.023), 0.28), pics.boiled, 'boil'), 9);

	/** what is drawn of it now, made again when the ground under the river is known @type {any[]} */
	let shapes = [];
	/** @type {ReturnType<typeof makeSpray>} */
	let spray = null;
	/** all shapes of the river, one a step, and at the end the change from the old ones in one go: a long river in one step held a picture for a quarter second */
	function* build() {
		/** @type {any[]} */
		const next = [];
		/** @type {ReturnType<typeof makeSpray>} */
		let cloud = null;
		let done = false;
		try {
			for (const l of layers) {
				const geometry = geometryOf(rows, spec, l.layer, l.slow, l.solid, l.back);
				if (geometry) next.push(visual(new THREE.Mesh(geometry, l.material), l.name, l.order));
				yield;
			}
			// the wet strip is a thing of real rivers, not of a brook one can step over
			for (const make of [() => (spec.width < 5 ? null : wetOf(rows, spec)), () => stonesOf(rows, spec.width, pics.ripple)]) {
				const mesh = make();
				if (mesh) next.push(mesh);
				yield;
			}
			if (spec.spray > 0) cloud = makeSpray(sprayFeet(rows, spec.width), puffCount(spec.spray, !!opts.light), edgeSpray(rows, spec.width), pics.puff);
			if (cloud) next.push(cloud.mesh);
			done = true;
		} finally {
			if (!done) free(next); // the river went away meanwhile
		}
		free(shapes);
		shapes = next;
		spray = cloud;
		if (next.length) group.add(...next);
	}
	/** @param {any[]} meshes */
	const free = (meshes) => {
		for (const m of meshes) {
			m.removeFromParent();
			m.geometry.dispose();
			if (!layers.some((l) => l.material === m.material)) m.material.dispose();
		}
	};
	for (const _ of build());

	/** the scene round the river, looked at once, in small pieces: the water lies on the ground, a rock in it has a waterline too @type {Generator<string | void, void> | null} */
	let search = spec.width >= 3 ? lookFor() : null;
	function* lookFor() {
		const v = new THREE.Vector3(), a = new THREE.Vector3(), b = new THREE.Vector3(), ball = new THREE.Sphere(), to = new THREE.Matrix4(), back = new THREE.Matrix4();
		/** @type {any[]} */
		const meshes = [];
		/** @type {any[]} */
		const rivers = [];
		/** @param {any} o */
		const gather = (o) => {
			if (o.userData?.__fluidVisual || o.visible === false) return;
			if (o.userData?.flowPath && o.userData.flowPath !== record) rivers.push(o);
			if (o.isMesh && !o.isSkinnedMesh && !o.isInstancedMesh && !o.userData?.flowPath && o.geometry?.getAttribute?.('position')) meshes.push(o);
			o.children.forEach(gather);
		};
		group.parent?.children.forEach(gather);
		const toRiver = (/** @type {any} */ o) => to.multiplyMatrices(back.copy(group.matrixWorld).invert(), o.matrixWorld);
		// only what lies near it
		const some = rows.filter((r, i) => i % 8 === 0 || i === rows.length - 1), reach = spec.width + 8 * Math.max(1, (rows[1]?.s ?? 1) - rows[0].s);
		const near = meshes.filter((o) => {
			if (!o.geometry.boundingSphere) o.geometry.computeBoundingSphere();
			ball.copy(o.geometry.boundingSphere).applyMatrix4(toRiver(o));
			return some.some((r) => ball.center.distanceTo(v.fromArray(r.p)) < ball.radius + reach);
		});
		yield;
		// 0. does it run into another river?
		const others = [], end = spec.points[spec.points.length - 1];
		for (const o of rivers) {
			o.updateWorldMatrix(true, false);
			toRiver(o);
			const s = normalizeFlowPath(o.userData.flowPath);
			s.points = s.points.map((/** @type {number[]} */ p) => v.fromArray(p).applyMatrix4(to).toArray());
			if (s.points.some((/** @type {number[]} */ p, /** @type {number} */ i) => i && beside(end, s.points[i - 1], p) < s.width + spec.width * 1.6 + 8)) {
				const own = waterRows(s), now = live.get(o.userData.flowPath);
				// it may lie higher than its path, on its ground: aimed at the path, the stream ran in under it and ended in a dark line
				if (now && meet(spec, [{ rows: own, width: s.width }])) {
					for (let n = 0; !now.done && n < 900; n++) yield 'wait';
					o.updateWorldMatrix(true, false);
					toRiver(o);
					// (by its place along the river: a ledge has more rows there)
					let j = 0;
					for (const r of own) {
						while (j + 1 < now.rows.length && Math.abs(now.rows[j + 1].s - r.s) <= Math.abs(now.rows[j].s - r.s)) j++;
						const q = now.rows[j];
						r.p = v.fromArray(q.p).applyMatrix4(to).toArray();
						r.over = q.over;
						r.shore = q.shore;
					}
				}
				others.push({ rows: own, width: s.width });
			}
			yield;
		}
		// 0b. does another one run into this? there its waterline opens
		/** @type {{s: number, bank: number, half: number}[]} */
		const joins = [];
		for (const o of rivers) {
			if (!o.parent) continue;
			o.updateWorldMatrix(true, false);
			toRiver(o);
			const s = normalizeFlowPath(o.userData.flowPath);
			s.points = s.points.map((/** @type {number[]} */ p) => v.fromArray(p).applyMatrix4(to).toArray());
			const last = s.points[s.points.length - 1];
			if (!spec.points.some((/** @type {number[]} */ p, /** @type {number} */ i) => i && beside(last, spec.points[i - 1], p) < spec.width + s.width * 1.6 + 8)) continue;
			const m = meet(s, [{ rows, width: spec.width }]);
			if (m) joins.push({ ...m.joins, half: (s.width / 2) * Math.min(1, s.width > 30 ? Math.max(0.24, 9 / s.width) : 1) * 1.45 });
			yield;
		}
		let hidden = false;
		for (const o of rivers) {
			const s = normalizeFlowPath(o.userData.flowPath);
			if (!o.parent || s.width < spec.width * 1.5) continue;
			o.updateWorldMatrix(true, false);
			toRiver(o);
			s.points = s.points.map((/** @type {number[]} */ p) => v.fromArray(p).applyMatrix4(to).toArray());
			hidden = behind(rows, { rows: waterRows(s), width: s.width }) || hidden;
			yield;
		}
		if (joins.length) spec = /** @type {any} */ ({ ...spec, joined: joins });
		const joined = meet(spec, others), drowned = !joined && spec.width > 30 && others.some((o) => inside(o, end[0], end[2]) > 0);
		if (drowned) spec = /** @type {any} */ ({ ...spec, drowned });
		if ((joined || rows.some((r) => r.covered)) && water.depthWrite) {
			// all the way there it still is the surface: without depth the Cinematic view took the river bed for it, and its shade broke into dark flecks
			const deep = (solid = water.clone());
			trash.push(deep);
			for (const l of layers.filter((q) => q.layer === 'body')) (l.solid = false), layers.push({ ...l, material: deep, solid: true });
			// the falling sheet gets its depth when all water is drawn: without any there was a line across the fall where the
			// depth ended, and written with its colour it cut straight edges into the strands behind it. The Cinematic view draws the
			// spray later still: from the edge on it leans back into the rock, else it hid the spray of the fall beside it
			const last = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide, forceSinglePass: true, transparent: true, colorWrite: false });
			trash.push(last);
			layers.push({ name: 'depth', layer: 'sheet', slow: undefined, material: last, order: 13, solid: true, back: true });
		}
		if (rows.some((r) => r.covered)) {
			// it ends under a wider one: drawn before it and without depth, else it cut the wide one out and its end was a dark line in the Cinematic view
			water.depthWrite = false;
			for (const l of layers) if (l.layer === 'body') l.order -= 0.5;
		}
		if (joined) {
			// it is drawn over that river and hides nothing of it: its faded end cut blocks out of the water below
			water.depthWrite = false;
			for (const l of layers) l.order += 0.5;
			spec = joined;
			rows.splice(0, rows.length, ...waterRows(spec));
		}
		// 1. the ground: leaves and glass are none
		const ground = groundUnder(rows, spec.width), wall = wallBehind(rows, spec.width), t9 = Array(9).fill(0);
		let left = 3e6;
		for (const o of near) {
			const m = [o.material].flat()[0];
			if (!o.parent || m?.transparent || m?.alphaTest > 0 || m?.alphaHash) continue;
			const p = o.geometry.getAttribute('position'), ix = o.geometry.index, n = ix ? ix.count : p.count;
			if ((left -= n) < 0) break;
			toRiver(o);
			for (let i = 0; i + 2 < n; i += 3) {
				for (let j = 0; j < 3; j++) v.fromBufferAttribute(p, ix ? ix.getX(i + j) : i + j).applyMatrix4(to).toArray(t9, j * 3);
				ground.add(t9);
				wall.add(t9);
				if (i % 3072 === 3069) {
					yield;
					toRiver(o);
				}
			}
			yield;
		}
		const out = wall.push();
		if (lieOn(rows, spec.width, ground.topAt, ground.fineAt) || out || joined || drowned || hidden || joins.length) yield* build();
		if (!(spec.foam > 0) || spec.width < 5) return;
		yield;
		// 2. what stands in the water
		const found = standing(rows, spec.width);
		left = 3e6;
		for (const o of near) {
			if (!o.parent) continue; // deleted meanwhile
			const p = o.geometry.getAttribute('position');
			if ((left -= p.count) < 0) break;
			toRiver(o);
			// a plain box has corners only, metres apart: walk along its edges too
			if (p.count < 3000) {
				const ix = o.geometry.index, n = ix ? ix.count : p.count;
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
		const mesh = visual(new THREE.Mesh(geometry, white), 'collars', 9);
		shapes.push(mesh);
		group.add(mesh);
	}
	let ticks = 0;

	return {
		group,
		/** @param {number} time seconds on the shared clock @param {any} [camera] the spray turns to it */
		tick(time, camera) {
			// after a second, when the scene is there: one river at a time, at most 2 ms a frame
			if (search && group.parent && ++ticks > 60 && (!looking || looking === group)) {
				looking = group;
				const until = performance.now() + 2;
				do {
					const step = search.next();
					if (step.done) {
						search = looking = null;
						group.userData.settled = mine.done = true;
					} else if (step.value) {
						looking = null; // the river it runs into goes first
						break;
					}
				} while (search && performance.now() < until);
			}
			// v runs against the way of the water, so the picture moves down the river; only the part under
			// one picture is kept: a big number would lose its fine steps on a phone
			for (const s of scrolls) {
				const turns = (time * s.pace) / s.period;
				// v grows by one turn a period, so u gives back what the skew takes: straight down the river on screen
				s.map.offset.set((time * s.drift - turns * s.skew * s.map.repeat.x) % 1, (turns * s.along) % 1);
			}
			if (group.parent && Math.abs(time - skyAt) > 1) {
				skyAt = time;
				let top = group.parent;
				while (top.parent) top = top.parent;
				const map = skyFor(top);
				for (const m of solid ? [water, sheet, solid] : [water, sheet]) {
					if (m.envMap === map) continue;
					m.needsUpdate = !m.envMap !== !map; // with or without: another program
					m.envMap = map;
				}
				const air = readAirLight(top), all = air.sky.map((v, i) => v + 0.6 * (air.sun?.color[i] ?? 0)), grey = (all[0] + all[1] + all[2]) / 3;
				if (grey > 0.01) for (const { material, own } of whites) material.color.fromArray(own.toArray().map((/** @type {number} */ c, /** @type {number} */ i) => c * Math.min(1.8, Math.max(0.6, (grey / Math.max(all[i], 0.001)) ** 0.5))));
			}
			spray?.tick(time, spec.spray, camera, group);
		},
		dispose() {
			if (looking === group) looking = null;
			search?.return();
			search = null;
			free(shapes);
			shapes = [];
			spray = null;
			group.removeFromParent();
			for (const t of trash) t.dispose();
		}
	};
}
