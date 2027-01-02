// WHISKERS THAT STAY WHOLE (lazy, with the coat). A whisker is a thin tube in the model, 0.3 to 0.4 mm wide: under a pixel it is drawn
// where a pixel's middle happens to lie in it, so it breaks into dots and dashes. Here it is drawn just over a pixel wide and covers
// that much less of what is behind it, as the soft edge of a coat is (furShader.js FUR_FRINGE). Only inside a render call, by lod.js's
// swaps: the mesh, its saves, a pick and a file have the model's own shape and material.
// @ts-ignore - no bundled three type declarations (project-wide)
import * as THREE from 'three';
import { get } from 'svelte/store';
import { globalCamera, globalRenderer, globalScene } from '../../stores/sceneStore';
import { ownGeometryOf, registerBatchPass, swapGeometryForPass, swapMaterialForPass } from '../lod.js';

/** pixels from the middle of a whisker to its corners: three corners are then 1.05 to 1.2 pixels wide from every side */
export const HALF = 0.7;
/** whiskers of a scene are bounded: meshes, and points each */
const MESHES = 32;
const POINTS = 6000;

/** The rings a mesh of thin tubes is made of: points joined by edges far shorter than their tube. A piece that is no thin tube keeps its shape.
 * @param {ArrayLike<number>} p positions @param {ArrayLike<number> | null} index
 * @returns {{ ring: Int32Array, middle: Float32Array, half: Float32Array, rings: number, tubes: number } | null} ring = of each point, -1 = of none; null = no tube here */
export function ringsOf(p, index) {
	const count = p.length / 3, many = index?.length ?? count;
	/** @type {Map<string, number>} */
	const at = new Map();
	// a seam has the same point twice
	const id = Int32Array.from({ length: count }, (_, i) => {
		const k = `${p[i * 3]},${p[i * 3 + 1]},${p[i * 3 + 2]}`;
		return at.get(k) ?? (at.set(k, i), i);
	});
	const groups = () => {
		const up = Int32Array.from({ length: count }, (_, i) => i);
		const top = (/** @type {number} */ i) => {
			while (up[i] !== i) i = up[i] = up[up[i]];
			return i;
		};
		return { top, join: (/** @type {number} */ a, /** @type {number} */ b) => void (up[top(a)] = top(b)) };
	};
	const corner = (/** @type {number} */ i) => id[index ? index[i] : i];
	const whole = groups();
	for (let t = 0; t + 2 < many; t += 3) whole.join(corner(t), corner(t + 1)), whole.join(corner(t), corner(t + 2));
	/** @type {Map<number, number[]>} its box */
	const box = new Map();
	for (let i = 0; i < count; i++) {
		const k = whole.top(id[i]);
		const b = box.get(k) ?? (box.set(k, [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity]), /** @type {number[]} */ (box.get(k)));
		for (let e = 0; e < 3; e++) (b[e] = Math.min(b[e], p[i * 3 + e])), (b[e + 3] = Math.max(b[e + 3], p[i * 3 + e]));
	}
	/** @type {Map<number, number>} */
	const long = new Map([...box].map(([k, b]) => [k, Math.hypot(b[3] - b[0], b[4] - b[1], b[5] - b[2])]));
	const around = groups();
	for (let i = 0; i < many; i++) {
		const a = corner(i), b = corner(i % 3 === 2 ? i - 2 : i + 1);
		if (b === undefined) continue;
		if (Math.hypot(p[a * 3] - p[b * 3], p[a * 3 + 1] - p[b * 3 + 1], p[a * 3 + 2] - p[b * 3 + 2]) < /** @type {number} */ (long.get(whole.top(a))) * 0.03) around.join(a, b);
	}
	/** @type {Map<number, number[]>} */
	const sets = new Map();
	for (let i = 0; i < count; i++) if (id[i] === i) sets.get(around.top(i))?.push(i) ?? sets.set(around.top(i), [i]);
	const list = [...sets.values()];
	const middle = new Float32Array(list.length * 3), half = new Float32Array(list.length);
	/** @type {Map<number, number>} rings of each piece, -1 = one of them is thick */
	const parts = new Map();
	const name = new Int32Array(count);
	list.forEach((set, r) => {
		// where a seam closes the two points may be a rounding apart: counted twice they would pull the middle to their side
		const one = set.length > 64 ? set : set.filter((i, k) => !set.slice(0, k).some((j) => Math.hypot(p[i * 3] - p[j * 3], p[i * 3 + 1] - p[j * 3 + 1], p[i * 3 + 2] - p[j * 3 + 2]) < /** @type {number} */ (long.get(whole.top(i))) * 1e-4));
		for (let e = 0; e < 3; e++) middle[r * 3 + e] = one.reduce((n, i) => n + p[i * 3 + e], 0) / one.length;
		for (const i of set) (name[i] = r), (half[r] = Math.max(half[r], Math.hypot(...[0, 1, 2].map((e) => p[i * 3 + e] - middle[r * 3 + e]))));
		const k = whole.top(set[0]), had = parts.get(k) ?? 0;
		parts.set(k, had < 0 || half[r] > /** @type {number} */ (long.get(k)) * 0.02 ? -1 : had + (half[r] > 0 ? 1 : 0));
	});
	const thin = (/** @type {number} */ i) => (parts.get(whole.top(i)) ?? 0) > 2;
	const ring = Int32Array.from({ length: count }, (_, i) => (thin(id[i]) ? name[id[i]] : -1));
	const tubes = [...parts.values()].filter((n) => n > 2).length;
	return tubes ? { ring, middle, half, rings: list.length, tubes } : null;
}

/** Each ring at least as wide as a picture can show, and how much it covers then.
 * @param {{ ring: Int32Array, middle: Float32Array, half: Float32Array, rings: number }} tube @param {ArrayLike<number>} from the model's points
 * @param {number[]} view how deep a point lies in the picture, in the mesh's own units: x y z and 1 @param {number} unit half a whisker's least width at depth 1, in those units
 * @param {boolean} flat no perspective @param {{ array: any }} position @param {{ array: any }} color written: where the points are, and in the fourth number how much they cover
 * @returns {boolean} is any of it wider than the model */
export function widen({ ring, middle, half, rings }, from, view, unit, flat, position, color) {
	const by = new Float32Array(rings);
	let any = false;
	for (let r = 0; r < rings; r++) {
		const deep = flat ? 1 : Math.max(1e-6, view[0] * middle[r * 3] + view[1] * middle[r * 3 + 1] + view[2] * middle[r * 3 + 2] + view[3]);
		by[r] = half[r] > 0 ? Math.max(1, (unit * deep) / half[r]) : 1;
	}
	for (let i = 0; i < ring.length; i++) {
		const r = ring[i], k = r < 0 ? 1 : by[r];
		if (k > 1) any = true;
		for (let e = 0; e < 3; e++) {
			const m = r < 0 ? 0 : middle[r * 3 + e];
			position.array[i * 3 + e] = k > 1 ? m + (from[i * 3 + e] - m) * k : from[i * 3 + e];
		}
		color.array[i * 4 + 3] = 1 / k;
	}
	return any;
}

/** @typedef {{ source: any, version: number, tube: any, from: Float32Array, geometry: any, bone: number, was: number[], wide: boolean, material: any, own: any, ready: boolean }} Worn */
/** @type {Map<any, Worn | null>} null = no whiskers in it */
const worn = new Map();
/** is the skin seen between the hairs: this screen's level has no undercoat */
let bare = false;
/** whose shadow is off inside this render call @type {any[]} */
const dark = [];

/** @param {any} mesh @param {any} g its own geometry @returns {Worn | null} */
function wear(mesh, g) {
	const a = g.attributes.position;
	if (a.count > POINTS || a.itemSize !== 3 || (g.index && g.index.isInterleavedBufferAttribute) || g.attributes.color || Object.keys(g.morphAttributes ?? {}).length) return null;
	const from = Float32Array.from({ length: a.count * 3 }, (_, i) => a.getComponent(Math.floor(i / 3), i % 3));
	const tube = ringsOf(from, g.index?.array ?? null);
	if (!tube) return null;
	const geometry = new THREE.BufferGeometry();
	for (const [k, v] of Object.entries(g.attributes)) if (k !== 'position' && !k.startsWith('_')) geometry.setAttribute(k, v);
	geometry.setAttribute('position', new THREE.BufferAttribute(from.slice(), 3).setUsage(THREE.DynamicDrawUsage));
	geometry.setAttribute('color', new THREE.BufferAttribute(new Float32Array(a.count * 4).fill(1), 4).setUsage(THREE.DynamicDrawUsage));
	geometry.setIndex(g.index);
	geometry.boundingSphere = g.boundingSphere ?? (g.computeBoundingSphere(), g.boundingSphere);
	const skin = mesh.isSkinnedMesh ? g.attributes : null;
	return { source: g, version: a.version, tube, from, geometry, bone: skin?.skinIndex ? skin.skinIndex.getX(0) : -1, was: [], wide: false, material: null, own: null, ready: false };
}
/** the buffers it shares with the model stay @param {Worn | null | undefined} e */
function shed(e) {
	if (!e) return;
	const g = e.geometry;
	g.setIndex(null);
	for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'color') g.deleteAttribute(k);
	g.dispose();
	e.material?.dispose();
}

/** A material it can be drawn with: the model's own, see-through @param {Worn} e @param {any} mesh */
function dress(e, mesh) {
	const own = mesh.material;
	if (e.own !== own || e.material?.userData.version !== own.version) {
		e.material?.dispose();
		e.own = own;
		e.material = own.clone();
		// the far side of a tube would cover it twice
		Object.assign(e.material, { transparent: true, depthWrite: false, vertexColors: true, side: own.side === THREE.DoubleSide ? THREE.FrontSide : own.side, userData: { version: own.version } });
		e.ready = false;
		link(e, mesh);
	}
	e.material.color.copy(own.color);
	e.material.emissive?.copy(own.emissive);
	for (const k of ['roughness', 'metalness', 'envMapIntensity', 'emissiveIntensity']) if (k in own) e.material[k] = own[k];
	return e.material;
}
/** its program is made beside the drawing; the model's own is drawn till then @param {Worn} e @param {any} mesh */
function link(e, mesh) {
	const [renderer, camera, scene] = [get(globalRenderer), get(globalCamera), get(globalScene)], mine = e.material;
	const done = () => void (e.material === mine && (e.ready = true));
	if (!renderer?.isWebGLRenderer || !camera || !scene) return done();
	/** @type {any} */
	const o = mesh.isSkinnedMesh ? new THREE.SkinnedMesh(e.geometry, mine) : new THREE.Mesh(e.geometry, mine);
	if (mesh.isSkinnedMesh) (o.skeleton = mesh.skeleton), o.bindMatrix.copy(mesh.bindMatrix);
	o.receiveShadow = mesh.receiveShadow;
	void import('../render/warm.js').then((W) => W.warmPrograms(renderer, o, camera, scene, { timeoutMs: 1500 })).then(done, done);
}

const place = new THREE.Matrix4();
const size = new THREE.Vector2();
/** @param {any} camera @param {any} [renderer] the one that draws */
function before(camera, renderer = get(globalRenderer)) {
	if (!worn.size || !renderer || renderer.xr?.isPresenting || camera.isArrayCamera) return;
	const target = renderer.getRenderTarget?.(), tall = target ? target.height : renderer.getDrawingBufferSize(size).y;
	for (const [mesh, had] of worn) {
		const g = ownGeometryOf(mesh); // a coarser one may be on it in this picture
		if (!mesh.visible || !g?.attributes?.position) continue;
		let e = had;
		if (e && (e.source !== g || e.version !== g.attributes.position.version)) shed(e), worn.set(mesh, (e = wear(mesh, g)));
		const own = mesh.material;
		if (!e || !own?.isMeshStandardMaterial || own.transparent || own.vertexColors || Object.hasOwn(own, 'onBeforeCompile')) continue;
		place.copy(mesh.matrixWorld);
		const bone = mesh.isSkinnedMesh ? mesh.skeleton?.bones[e.bone] : null;
		if (bone) place.multiply(mesh.bindMatrixInverse).multiply(bone.matrixWorld).multiply(mesh.skeleton.boneInverses[e.bone]).multiply(mesh.bindMatrix);
		const scale = place.getMaxScaleOnAxis(), m = place.premultiply(camera.matrixWorldInverse).elements;
		const unit = HALF / ((camera.projectionMatrix.elements[5] * tall) / 2) / scale;
		const now = [-m[2], -m[6], -m[10], -m[14], unit];
		if (!now.every(Number.isFinite)) continue;
		// a breathing animal does not write its whiskers anew
		if (e.was.length !== 5 || now.some((v, i) => Math.abs(v - /** @type {Worn} */ (e).was[i]) > 0.01 * Math.max(Math.abs(v), i < 3 ? scale : 0))) {
			e.was = now;
			const { position, color } = e.geometry.attributes;
			e.wide = widen(e.tube, e.from, now, unit, !!camera.isOrthographicCamera, position, color);
			position.needsUpdate = color.needsUpdate = true;
		}
		if (!e.wide) continue;
		const material = dress(e, mesh);
		// The Cinematic view smooths edges over pictures by depth: over moving fur a whisker without it is dashed. Its ambient occlusion reads the same depth and
		// takes the widened tube for a solid one: on bare skin that is dark grain, and there the smoothing does without
		material.depthWrite = !!renderer.isWebGPURenderer && !bare;
		if (!e.ready) continue;
		swapGeometryForPass(mesh, e.geometry);
		swapMaterialForPass(mesh, material);
		// as wide as a pixel of this picture it would cast a bar
		if (mesh.castShadow) dark.push(mesh), (mesh.castShadow = false);
	}
}
function after() {
	for (const m of dark) m.castShadow = true;
	dark.length = 0;
}

/** After each look at the tree: the whiskers of the animals with a coat. @param {any[]} holders the objects with a record @param {any} root what the scene's objects hang on
 * @param {boolean} [skin] has this screen's level no undercoat */
export function scanWhiskers(holders, root, skin = false) {
	bare = skin;
	// a coat may be on one part of an animal and its whiskers on the next: the whole object is looked through
	const tops = new Set(holders.map((h) => {
		while (h.parent && h.parent !== root && !h.parent.isScene) h = h.parent;
		return h;
	}));
	/** @type {Set<any>} */
	const now = new Set();
	for (const h of tops)
		h.traverse((/** @type {any} */ o) => {
			if (now.size < MESHES && o.isMesh && !o.isInstancedMesh && o.geometry?.attributes?.position && !Array.isArray(o.material) && /whisker/i.test(o.name + ' ' + (o.material?.name ?? ''))) now.add(o);
		});
	for (const [m, e] of worn) if (!now.has(m)) shed(e), worn.delete(m);
	for (const m of now) if (!worn.has(m)) worn.set(m, wear(m, m.geometry));
	if (worn.size) registerBatchPass({ before, after }, 'whiskers');
}

/** tests */
export const whiskersDebug = () => [...worn].map(([m, e]) => ({ uuid: m.uuid, tubes: e?.tube.tubes ?? 0, wide: !!e?.wide, ready: !!e?.ready }));
