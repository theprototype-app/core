// WET SURFACES, THE LIVE HALF (lazy: environment.js imports it the first time a scene has rain). It marks the scene's
// physical materials, writes the shared numbers each frame from the rain record and the session clock, and draws the
// SHELTER MAP: the height of the highest surface over every point, seen from above, so the ground under a roof stays
// dry and nothing has to be set up for it. Visual only: no object, material setting or message changes.
import * as THREE from 'three';
import { get } from 'svelte/store';
import { globalScene, globalRenderer, objectsGroup } from '../../stores/sceneStore';
import { environment, shadowTier } from '../environment';
import { sessionNow } from '../sessionClock';
import { createRenderTarget } from '../render';
import { wetAt, rainIdle, wetHook } from './rainCore.js';
import { installWetShader, wetDefines, WET, WET_MAP, WET_KEYS } from './wetShader.js';

/** new and swapped materials are found, and moved roofs noticed, this often (ms) */
const SCAN_MS = 500;
/** the shelter map covers at most this much (m); a bigger scene gets the part round its middle */
const SHELTER_MAX = 160;
const SHELTER_PX = { pc: 1024, phone: 512, quest: 512 };

/** material -> the define keys WE added @type {Map<any, string[]>} */
let marked = new Map();
let low = false;
let nextScan = 0;
/** @type {any} */
let target = null;
let shelterSig = 0;
const stats = { scans: 0, shelterDraws: 0 };

/** @param {any} m */
const canBeWet = (m) => (m?.type === 'MeshStandardMaterial' || m?.type === 'MeshPhysicalMaterial') && !m.userData?.neverWet;

/** @param {any} material */
function mark(material) {
	const own = marked.get(material);
	if (own && own.every((k) => k in (material.defines ?? {}))) return own;
	const add = wetDefines(low);
	const keys = Object.keys(add).filter((k) => !(k in (material.defines ?? {})));
	material.defines = { ...(material.defines ?? {}), ...add };
	material.needsUpdate = true;
	return keys;
}

/** @param {any} material @param {string[]} keys */
function unmark(material, keys) {
	if (!material.defines) return;
	for (const k of keys) delete material.defines[k];
	material.needsUpdate = true;
}

function scan() {
	stats.scans++;
	const scene = get(globalScene);
	if (!scene) return;
	/** @type {Map<any, string[]>} */
	const next = new Map();
	scene.traverse((/** @type {any} */ o) => {
		if (!o.isMesh || !o.material) return;
		for (const m of Array.isArray(o.material) ? o.material : [o.material]) if (canBeWet(m) && !next.has(m)) next.set(m, mark(m));
	});
	marked = next; // a material no mesh uses any more is dropped with its marks: nothing draws it
}

// ---- shelter ------------------------------------------------------------------------------------

const heightMaterial = new THREE.ShaderMaterial({
	uniforms: { uRange: { value: new THREE.Vector2(0, 1) } },
	vertexShader: /* glsl */ `
		uniform vec2 uRange;
		varying float vH;
		void main() {
			vec4 p = vec4(position, 1.0);
			#ifdef USE_INSTANCING
				p = instanceMatrix * p;
			#endif
			p = modelMatrix * p;
			vH = (p.y - uRange.x) / uRange.y;
			gl_Position = projectionMatrix * viewMatrix * p;
		}`,
	fragmentShader: /* glsl */ `varying float vH; void main() { gl_FragColor = vec4(vH, 0.0, 0.0, 1.0); }`,
	side: THREE.DoubleSide
});

/** the meshes that can keep rain off, as [mesh] in tree order (a hidden branch is out; so is a character) */
function roofs() {
	/** @type {any[]} */
	const out = [];
	const walk = (/** @type {any} */ o) => {
		if (!o.visible) return;
		if (o.isMesh && o.geometry?.attributes?.position && !o.isSkinnedMesh) {
			const m = Array.isArray(o.material) ? o.material[0] : o.material;
			if (m && m.visible !== false && !(m.transparent && m.opacity < 0.05)) out.push(o);
		}
		for (const c of o.children) walk(c);
	};
	const group = get(objectsGroup);
	if (group) walk(group);
	return out;
}

/** @param {any[]} list */
function signature(list) {
	let s = list.length;
	for (const o of list) {
		const e = o.matrixWorld.elements;
		s = Math.fround(s * 1.0001 + o.id * 0.37 + e[0] * 3.1 + e[2] * 5.3 + e[5] * 7.7 + e[10] * 1.9 + e[12] + e[13] * 2.3 + e[14] * 4.1 + (o.geometry.attributes.position.version ?? 0));
	}
	return s;
}

const box = new THREE.Box3();
const all = new THREE.Box3();
const centre = new THREE.Vector3();
const size = new THREE.Vector3();
const camera = new THREE.OrthographicCamera();

/** @param {any} renderer @param {boolean} wanted */
function shelter(renderer, wanted) {
	if (!wanted) {
		WET[7] = 0;
		shelterSig = 0;
		return;
	}
	const list = roofs();
	const sig = signature(list);
	if (sig === shelterSig && target) return;
	shelterSig = sig;
	all.makeEmpty();
	for (const o of list) {
		if (o.isInstancedMesh) {
			if (!o.boundingBox) o.computeBoundingBox();
			box.copy(o.boundingBox);
		} else {
			if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
			box.copy(o.geometry.boundingBox);
		}
		all.union(box.applyMatrix4(o.matrixWorld));
	}
	if (all.isEmpty() || !Number.isFinite(all.min.x + all.max.x + all.min.y + all.max.y + all.min.z + all.max.z)) {
		WET[7] = 0;
		return;
	}
	all.getCenter(centre);
	all.getSize(size);
	const span = Math.min(SHELTER_MAX, Math.max(size.x, size.z) + 1);
	const height = Math.max(size.y, 0.1);

	const px = SHELTER_PX[shadowTier(renderer)] ?? 512;
	if (target && target.width !== px) {
		target.dispose();
		target = null;
	}
	target ??= createRenderTarget(px, px, {
		type: THREE.HalfFloatType,
		format: THREE.RedFormat,
		minFilter: THREE.NearestFilter,
		magFilter: THREE.NearestFilter,
		generateMipmaps: false
	});

	// proxies in a scene of their own: the real one has hooks (LOD, water passes, kit batches) that belong to a frame
	const scene = new THREE.Scene();
	scene.matrixWorldAutoUpdate = false;
	for (const o of list) {
		const p = o.isInstancedMesh ? new THREE.InstancedMesh(o.geometry, heightMaterial, 0) : new THREE.Mesh(o.geometry, heightMaterial);
		if (o.isInstancedMesh) {
			/** @type {any} */ (p).instanceMatrix = o.instanceMatrix;
			/** @type {any} */ (p).count = o.count;
		}
		p.matrixAutoUpdate = false;
		p.frustumCulled = false;
		p.matrixWorld.copy(o.matrixWorld);
		scene.add(p);
	}
	const half = span / 2;
	Object.assign(camera, { left: -half, right: half, top: half, bottom: -half, near: 0, far: height + 2 });
	// looking down with +x right and +z DOWN the picture; the shader's v therefore runs along -z (flipped there)
	camera.position.set(centre.x, all.max.y + 1, centre.z);
	camera.up.set(0, 0, -1);
	camera.lookAt(centre.x, all.max.y - 1, centre.z);
	camera.updateMatrixWorld(true);
	camera.updateProjectionMatrix();
	heightMaterial.uniforms.uRange.value.set(all.min.y, height);

	const was = renderer.getRenderTarget();
	const xr = renderer.xr.enabled;
	const auto = renderer.shadowMap.autoUpdate;
	const colour = renderer.getClearColor(new THREE.Color());
	const alpha = renderer.getClearAlpha();
	renderer.xr.enabled = false;
	renderer.shadowMap.autoUpdate = false;
	renderer.setRenderTarget(target);
	renderer.setClearColor(0x000000, 0);
	renderer.clear();
	renderer.render(scene, camera);
	renderer.setRenderTarget(was);
	renderer.setClearColor(colour, alpha);
	renderer.shadowMap.autoUpdate = auto;
	renderer.xr.enabled = xr;
	stats.shelterDraws++;

	WET_MAP.map = target.texture;
	WET.set([centre.x, centre.z, 1 / span, 1, all.min.y, height, 0, 0], 4);
}

// ---- the frame ------------------------------------------------------------------------------------

function tick() {
	const rain = get(environment).rain ?? null;
	const now = sessionNow();
	if (rainIdle(rain, now)) return stop();
	const [film, pool] = wetAt(rain, now);
	WET[0] = film;
	WET[1] = pool;
	WET[2] = (now / 1000) % 1000; // the patterns repeat over whole seconds of this
	WET[3] = rain.level;
	const t = performance.now();
	if (t < nextScan) return;
	nextScan = t + SCAN_MS;
	const renderer = get(globalRenderer);
	if (!renderer) return;
	const wantLow = shadowTier(renderer) !== 'pc';
	if (wantLow !== low) {
		clearMarks();
		low = wantLow;
	}
	scan();
	if (renderer.isWebGLRenderer) shelter(renderer, rain.shelter);
}

function clearMarks() {
	for (const [m, keys] of marked) unmark(m, keys);
	marked = new Map();
}

/** back to the dry scene, byte for byte */
function stop() {
	wetHook.tick = null;
	clearMarks();
	WET.fill(0);
	WET_MAP.map = null;
	target?.dispose();
	target = null;
	shelterSig = 0;
	nextScan = 0;
}

/** The scene has rain (or is still wet): start drawing it. Safe to call again. */
export function wakeWet() {
	installWetShader();
	nextScan = 0;
	wetHook.tick = tick;
}

/** the open-ground wetness this screen draws now, and what the runtime holds (tests, the agent's read) */
export function wetDebug() {
	return { film: WET[0], pool: WET[1], rain: WET[3], shelter: WET[7] === 1, low, materials: marked.size, running: !!wetHook.tick, ...stats };
}

/** is a world point under something, by the drawn map? (tests) @param {number} x @param {number} y @param {number} z */
export async function shelteredAt(x, y, z) {
	const renderer = get(globalRenderer);
	if (!target || !renderer) return false;
	const { readPixelsSync } = await import('../render');
	const u = (x - WET[4]) * WET[6] + 0.5;
	const v = 0.5 - (z - WET[5]) * WET[6];
	const out = new Uint16Array(4);
	readPixelsSync(renderer, target, Math.floor(u * target.width), Math.floor(v * target.height), 1, 1, out);
	return THREE.DataUtils.fromHalfFloat(out[0]) > (y - WET[8]) / WET[9] + 0.25 / WET[9];
}
export { WET_KEYS };
