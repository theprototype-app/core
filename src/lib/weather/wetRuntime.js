// WET SURFACES, THE LIVE HALF (lazy: wetGate.js imports it the first time something is wet). It marks the scene's
// physical materials, writes the shared numbers each frame from the rain record and the session clock, and draws the
// SHELTER MAP: the height of the highest surface over every point, seen from above, so the ground under a roof stays
// dry and nothing has to be set up for it. Visual only: no object, material setting or message changes.
import * as THREE from 'three';
import { get } from 'svelte/store';
import { globalScene, globalRenderer, globalCamera, objectsGroup } from '../../stores/sceneStore';
import { environment, presetPayload, shadowTier } from '../environment';
import { filmMs, filmWall, filming } from '../filmClock.js';
import { sessionNow } from '../sessionClock';
import { createRenderTarget } from '../render';
import { compileAsync } from '../render/compile.js';
import { picture } from '../render/view.js';
import { addDeformer, removeDeformer, hasDeformer } from '../vertexDeform.js';
import { isHeld } from '../play/loadHold.js';
import { wetOf } from './rainCore.js';
import { skinParts } from './wetSkin.js';
import { wetAt, rainIdle, wetSpring } from './rainMath.js';
import { rainShown, owned, driven, zones, lookForWet } from './wetSources.js';
import { tickRainFall, stopRainFall, lightRain, rainFallDebug } from './rainFall.js';
import { texturesOf, setMirrorGround, scanMirror, tickMirror, stopMirror, mirrorDebug } from './wetMirror.js';
import { installWetShader, wetDefines, WET, WET_MAP } from './wetShader.js';

/** new and swapped materials are found, and moved roofs noticed, this often (ms) */
const SCAN_MS = 500;
/** the least time between scans, whatever a node takes hold of (ms) */
const SCAN_FLOOR_MS = 100;
/** marks stay this long after the last wet frame (ms): a source that flickers must not re-mark the scene each time */
const LINGER_MS = 5000;
/** the shelter map covers at most this much (m); a bigger scene gets the part round its middle */
const SHELTER_MAX = 160;
const SHELTER_PX = { pc: 1024, phone: 512, quest: 512 };

/** material -> the define keys WE added @type {Map<any, string[]>} */
let marked = new Map();
let low = false;
let running = false;
let nextScan = 0;
/** the driven objects the last scan knew @type {Set<string>} */
let seen = new Set();
/** @type {any} */
let target = null;
/** rain that was there when the scene opened comes in softly: 0 until all its programs are made, then up to 1 over SOFT_MS (it came in parts, each at a blow). Not behind
 * a play link's loading screen: there the first picture is wet. Rain set just now keeps its own times (0 s = at once) */
let soft = 1;
let softAt = 0;
const SOFT_MS = 1000;
/** rain set longer ago than this came with the scene (ms) */
const CAME_MS = 10000;
/** who draws the shelter map when the standard view is not drawing (cinematic/wetCover.js) @type {((job: { list: any[], camera: any, min: number, height: number, px: number }) => any) | null} */
let drawer = null;
/** is there a map to read? */
let mapped = false;
let shelterSig = 0;
/** is the scene wider than the map? */
let wide = false;
let nextShelter = 0;
/** when something was last wet, and when the whole scene last was @type {{ any: number, all: number }} */
const last = { any: 0, all: 0 };
let scannedAt = 0;
const stats = { scans: 0, shelterDraws: 0 };

/** @param {any} m */
const canBeWet = (m) => (m?.type === 'MeshStandardMaterial' || m?.type === 'MeshPhysicalMaterial') && !m.userData?.neverWet;

/** texture slots the lights and the sky take of every material's 16 (the mirror needs a free one: a program over the limit
 * does not link and its object would vanish) */
let slotsTaken = 0;
let slotsMax = 16;
/** @param {any} material */
const mirrorFits = (material) => !low && slotsTaken + texturesOf(material) + 2 <= slotsMax; // + the shelter map and the mirror

/** no slot left even for the shelter map: the object stays dry-looking rather than vanish (texturesOf keeps two spare: three's
 * own table and this one) @param {any} material */
const wetFits = (material) => slotsTaken + texturesOf(material) <= slotsMax;

/** @param {any} material */
function mark(material) {
	const own = marked.get(material);
	const mirror = mirrorFits(material);
	if (own && own.every((k) => k in (material.defines ?? {})) && 'TP_WET_MIRROR' in material.defines === mirror) return own;
	if (own) unmark(material, own);
	const add = wetDefines(low, mirror);
	known.add(material);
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

// ---- an object's own wetness ----------------------------------------------------------------------
const OWN = 'wet';
const OWN_KEY = 'wetown2';
const OWN_DECL = '#define TP_WET_OWN\nuniform vec3 woOwn;\n';
/** mesh -> its uniform value (x = always this wet, y = 1 when rain reaches it, z = 1 on skin beside a head with hair, wetSkin.js) @type {Map<any, any>} */
let ownMeshes = new Map();

/** @typedef {{ amount: number, rain: boolean, skin: boolean }} Own */
/** Every mesh under an object with its own wetness gets one number of its own (vertexDeform's one clone per mesh); the
 * nearest such object up the tree decides. So does skin beside a head with hair, in the rain too. @param {boolean} everything */
function ownOf(everything) {
	/** @type {Map<any, Own>} */
	const own = new Map();
	const group = get(objectsGroup);
	const wanted = group && (everything || owned.size || driven.size);
	const skin = wanted ? skinParts(group) : new Set();
	/** @param {any} o @param {any} from */
	const walk = (o, from) => {
		const w = driven.get(o.uuid) ?? wetOf(o.userData?.wet) ?? from;
		if ((w || (everything && skin.has(o))) && o.isMesh && o.material && [o.material].flat().every(canBeWet)) own.set(o, { amount: w?.amount ?? 0, rain: !w || !!w.rain, skin: skin.has(o) });
		for (const c of o.children) walk(c, w);
	};
	if (wanted) walk(group, null);
	return own;
}

/** @param {Map<any, Own>} own */
function ownWetness(own) {
	/** @type {Map<any, any>} */
	const next = new Map();
	for (const [o, w] of own) {
		if (making.has(o)) continue;
		let value = ownMeshes.get(o);
		if (!value || !hasDeformer(o, OWN)) {
			value ??= new THREE.Vector3();
			addDeformer(o, OWN, { kind: OWN, prefix: 'wo', key: OWN_KEY, decl: '', vertex: '#include <begin_vertex>', fragment: OWN_DECL, uniforms: { woOwn: { value } } }, { slots: true });
		}
		value.set(w.amount, w.rain ? 1 : 0, w.skin ? 1 : 0);
		next.set(o, value);
	}
	for (const mesh of ownMeshes.keys()) if (!next.has(mesh)) removeDeformer(mesh, OWN);
	ownMeshes = next;
}

// ---- the wet programs, made before they are drawn with ---------------------------------------------
/** nothing waits longer for its program than this (ms) */
const MAKING_MS = 4000;
/** meshes that stay dry until their wet programs are ready (linked in the picture that got wet first, the skin under a head of hair stood still for a second) @type {Map<any, { done: boolean }[]>} */
const making = new Map();
/** material -> its wet programs by what else decides them (programKey), made or in the making @type {WeakMap<any, Map<string, { done: boolean }>>} */
let made = new WeakMap();
/** materials that have been wet since the last stop: what is wet stays wet, whatever program it needs next @type {WeakSet<any>} */
let known = new WeakSet();
/** stands in for what the view draws into @type {any} */
let inView = null;

/** what three's program takes from the mesh (WebGLPrograms.getParameters; receiveShadow is a uniform), and what is ours @param {any} o @param {boolean} own */
function programKey(o, own) {
	const { attributes: a, morphAttributes: m } = o.geometry;
	const morph = m.position ?? m.normal ?? m.color;
	return [own, low, o.isSkinnedMesh, o.isInstancedMesh && [!!o.instanceColor, !!o.morphTexture], o.isBatchedMesh && [!!o._colorsTexture], !!a.position, !!a.normal, !!a.tangent, a.color?.itemSize, morph && [morph.length, !!m.position, !!m.normal, !!m.color]].join('|');
}

/** Makes the wet programs of what gets wet now, one material of its own for each different one; every mesh drawn with it waits.
 * @param {any[]} meshes what is visible (the rest links when it is shown) @param {Map<any, Own>} own */
function makeFirst(meshes, own) {
	/** @type {any} */
	const renderer = get(globalRenderer);
	const [scene, camera] = [get(globalScene), get(globalCamera)];
	if (drawer || filming() || !renderer?.isWebGLRenderer || !renderer.compileAsync || !scene || !camera) return;
	const job = { done: false };
	/** @type {{ o: any, was: any, twins: any[] }[]} */
	const fresh = [];
	for (const o of meshes) {
		const mine = own.has(o);
		if (!o.material || !o.geometry || (mine && ownMeshes.has(o) && hasDeformer(o, OWN))) continue;
		const slots = [o.material].flat().filter((m) => canBeWet(m) && m.visible && (mine || !known.has(m)) && wetFits(m));
		if (!slots.length) continue;
		const key = programKey(o, mine);
		const twins = [];
		const jobs = [];
		for (const m of slots) {
			let of = made.get(m);
			if (!of) made.set(m, (of = new Map()));
			if (!of.has(key)) {
				of.set(key, job);
				twins.push(twinOf(m, mine));
			}
			const wait = /** @type {{ done: boolean }} */ (of.get(key));
			if (!wait.done) jobs.push(wait);
		}
		if (jobs.length) making.set(o, jobs);
		if (twins.length) fresh.push({ o, was: o.material, twins });
	}
	if (!fresh.length) return;
	const of = renderer.properties?.get([fresh[0].was].flat()[0]);
	const before = renderer.getRenderTarget();
	/** @type {Promise<any>} */
	let done;
	try {
		// a picture that goes through the view's own target has other programs than one straight to the screen. What was never drawn
		// cannot tell: a loaded street was made ready for the screen, and then again in its pictures (up to 2.9 s of standing still)
		if (picture.into ? picture.into === 'buffer' : of?.outputColorSpace === THREE.ColorManagement.workingColorSpace) renderer.setRenderTarget((inView ??= createRenderTarget(1, 1)));
		for (const { o, twins } of fresh) o.material = twins.length > 1 ? twins : twins[0];
		done = compileAsync(renderer, { traverse: (/** @type {(o: any) => void} */ f) => fresh.forEach(({ o }) => f(o)), traverseVisible() {} }, camera, scene);
	} finally {
		for (const { o, was } of fresh) o.material = was;
		renderer.setRenderTarget(before);
	}
	const go = () => {
		job.done = true;
		for (const [o, jobs] of making) if (jobs.every((j) => j.done)) making.delete(o);
		nextScan = 0;
	};
	const limit = setTimeout(go, MAKING_MS);
	done.catch(() => {}).then(() => {
		clearTimeout(limit);
		go();
		setTimeout(() => fresh.forEach(({ twins }) => twins.forEach((m) => m.dispose())), 2000); // until then the programs are kept for the meshes
	});
}

/** a material as mark() and the wetness of its own leave it: the same program @param {any} material @param {boolean} own */
function twinOf(material, own) {
	const twin = material.clone();
	const { onBeforeCompile } = material, key = material.customProgramCacheKey() + (own ? '|' + OWN_KEY : '');
	twin.defines = { ...(material.defines ?? {}), ...wetDefines(low, mirrorFits(material)) };
	twin.customProgramCacheKey = () => key;
	twin.onBeforeCompile = (/** @type {any} */ shader, /** @type {any} */ renderer) => {
		onBeforeCompile.call(material, shader, renderer);
		if (!own) return;
		shader.uniforms.woOwn = { value: new THREE.Vector3() };
		shader.fragmentShader = OWN_DECL + shader.fragmentShader;
	};
	return twin;
}

/** between scans a node moves its number every frame*/
function pushDriven() {
	for (const w of driven.values()) {
		const o = w.object;
		o?.traverse?.((/** @type {any} */ m) => {
			if (m === o || !(driven.has(m.uuid) || m.userData?.wet)) ownMeshes.get(m)?.set(w.amount, w.rain ? 1 : 0, ownMeshes.get(m).z);
		});
	}
}

const zoneAt = new THREE.Vector3();
const eye = new THREE.Vector3();
/** the four zones nearest to the camera */
function writeZones() {
	WET.fill(0, 28, 32);
	if (!zones.size) return false;
	const cam = get(globalCamera);
	if (cam) eye.setFromMatrixPosition(cam.matrixWorld);
	const list = [...zones.values()]
		.filter((z) => z.object?.parent && z.strength !== 0)
		.map((z) => {
			const p = zoneAt.setFromMatrixPosition(z.object.matrixWorld);
			return { p: [p.x, p.y, p.z], z, d: p.distanceTo(eye) - z.radius };
		})
		.filter(({ p }) => Number.isFinite(p[0] + p[1] + p[2])) // nested transforms can overflow; one such zone would blacken everything
		.sort((a, b) => a.d - b.d)
		.slice(0, 4);
	list.forEach(({ p, z }, i) => {
		WET.set([p[0], p[1], p[2], z.radius], 12 + i * 4);
		WET[28 + i] = z.strength;
	});
	return list.some(({ z }) => z.strength > 0);
}

/** the batches kitInstancing.js draws copies with: hidden between pictures, shown inside each one @param {any} o */
const drawnInPass = (o) => o.isInstancedMesh && o.userData.local && o.count > 0;

/** @param {boolean} everything rain or a wetting zone: all of the scene; else only the objects wet on their own */
function scan(everything) {
	stats.scans++;
	const scene = get(globalScene);
	if (!scene) return;
	/** @type {Map<any, string[]>} */
	const next = new Map();
	const take = (/** @type {any} */ o) => {
		if (!o.isMesh || !o.material) return;
		for (const m of Array.isArray(o.material) ? o.material : [o.material]) if (canBeWet(m) && !next.has(m) && wetFits(m) && (known.has(m) || !held.has(m))) next.set(m, mark(m));
	};
	const own = ownOf(everything);
	/** @type {any[]} */
	const shown = [];
	slotsTaken = scene.environment ? 1 : 0;
	scene.traverseVisible((/** @type {any} */ o) => {
		if (o.isMesh && (everything || own.has(o))) shown.push(o);
		if (everything) for (const c of o.children) if (!c.visible && drawnInPass(c)) shown.push(c);
		if (o.isLight && o.castShadow) slotsTaken++;
		if (o.isSpotLight && o.map) slotsTaken++;
		if (o.isRectAreaLight) slotsTaken += 2;
	});
	slotsMax = get(globalRenderer)?.capabilities?.maxTextures ?? 16;
	makeFirst(shown, own);
	const held = new Set([...making.keys()].flatMap((o) => o.material));
	ownWetness(own);
	scanMirror(scene);
	if (everything) scene.traverse(take);
	else for (const m of ownMeshes.keys()) take(m);
	for (const [m, keys] of marked) if (!next.has(m)) unmark(m, keys);
	marked = next;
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

/** a place the map can hold: nested transforms can overflow, and a far-off stray is nobody's roof @param {any} matrix */
const sane = (matrix) => matrix.elements.every((/** @type {number} */ v) => Math.abs(v) < 1e6);

/** the meshes that can keep rain off, as [mesh] in tree order (a hidden branch is out; so is a character) */
function roofs() {
	/** @type {any[]} */
	const out = [];
	const walk = (/** @type {any} */ o) => {
		if (!o.visible) return;
		if (o.isMesh && o.geometry?.attributes?.position && !o.isSkinnedMesh) {
			const m = Array.isArray(o.material) ? o.material[0] : o.material;
			if (m && m.visible !== false && !(m.transparent && m.opacity < 0.05) && sane(o.matrixWorld)) out.push(o);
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
	// drawn even when roofs do not count: the splashes of the falling rain land on what it holds
	if (mapped) WET[7] = wanted ? 1 : 0;
	const began = performance.now();
	if (mapped && began < nextShelter) return;
	const list = roofs();
	// a scene wider than the map: the part round the viewer, moved on in steps
	let sig = signature(list);
	const viewer = get(globalCamera);
	if (viewer) eye.setFromMatrixPosition(viewer.matrixWorld);
	const step = SHELTER_MAX / 4;
	const [nearX, nearZ] = [eye.x, eye.z].map((v) => (Number.isFinite(v) ? Math.round(v / step) * step : 0));
	if (wide) sig += nearX * 0.013 + nearZ * 0.017;
	if (sig === shelterSig && mapped) return;
	shelterSig = sig;
	setMirrorGround(list);
	all.makeEmpty();
	for (const o of list) {
		if (o.isInstancedMesh) {
			if (!o.boundingBox) o.computeBoundingBox();
			box.copy(o.boundingBox);
		} else {
			if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
			box.copy(o.geometry.boundingBox);
		}
		box.applyMatrix4(o.matrixWorld);
		if ([...box.min.toArray(), ...box.max.toArray()].every((v) => Math.abs(v) < 1e6)) all.union(box);
	}
	if (all.isEmpty() || !Number.isFinite(all.min.x + all.max.x + all.min.y + all.max.y + all.min.z + all.max.z)) {
		WET[7] = 0;
		return;
	}
	all.getCenter(centre);
	all.getSize(size);
	const span = Math.min(SHELTER_MAX, Math.max(size.x, size.z) + 1);
	wide = Math.max(size.x, size.z) >= SHELTER_MAX;
	if (wide) {
		centre.x = nearX;
		centre.z = nearZ;
	}
	const height = Math.max(size.y, 0.1);

	const px = SHELTER_PX[shadowTier(renderer)] ?? 512;
	const half = span / 2;
	Object.assign(camera, { left: -half, right: half, top: half, bottom: -half, near: 0, far: height + 2 });
	// looking down with +x right and +z DOWN the picture; the shader's v therefore runs along -z (flipped there)
	camera.position.set(centre.x, all.max.y + 1, centre.z);
	camera.up.set(0, 0, -1);
	camera.lookAt(centre.x, all.max.y - 1, centre.z);
	camera.updateMatrixWorld(true);
	camera.updateProjectionMatrix();
	WET_MAP.map = drawer ? drawer({ list, camera, min: all.min.y, height, px }) : drawHeights(renderer, list, px, height);
	mapped = true;
	stats.shelterDraws++;

	// something moving redraws this again and again: a scene where that is dear gets it less often (at most 2% of the time)
	nextShelter = began + Math.min(5000, (performance.now() - began) * 50);
	WET.set([centre.x, centre.z, 1 / span, wanted ? 1 : 0, all.min.y, height, 0, 0], 4);
}

const NO_MATRIX = new THREE.InstancedBufferAttribute(new Float32Array(16), 16);

/** the standard view's own draw of the map @param {any} renderer @param {any[]} list @param {number} px @param {number} height */
function drawHeights(renderer, list, px, height) {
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
	heightMaterial.uniforms.uRange.value.set(all.min.y, height);

	const was = renderer.getRenderTarget();
	const xr = renderer.xr.enabled;
	const auto = renderer.shadowMap.autoUpdate;
	const colour = renderer.getClearColor(new THREE.Color());
	const alpha = renderer.getClearAlpha();
	try {
		renderer.xr.enabled = false;
		renderer.shadowMap.autoUpdate = false;
		renderer.setRenderTarget(target);
		renderer.setClearColor(0x000000, 0);
		renderer.clear();
		renderer.render(scene, camera);
	} finally {
		renderer.setRenderTarget(was);
		renderer.setClearColor(colour, alpha);
		renderer.shadowMap.autoUpdate = auto;
		renderer.xr.enabled = xr;
		// each proxy has a vertex array of its own; three also deletes the buffer it points at, which is the live mesh's: swap it
		for (const p of /** @type {any[]} */ (scene.children))
			if (p.isInstancedMesh) {
				p.instanceMatrix = NO_MATRIX;
				p.dispose();
			}
	}
	return target.texture;
}

/** The Cinematic view draws the map with its own renderer while it is on (null gives it back). Either way the old picture
 * belongs to the other renderer: forget it. @param {((job: any) => any) | null} fn */
export function setShelterDrawer(fn) {
	drawer = fn;
	stopRainFall(); // the two views do not draw the same layers: made again with the next frame
	forgetMap();
}

function forgetMap() {
	mapped = false;
	WET_MAP.map = null;
	WET.fill(0, 4, 12);
	target?.dispose();
	target = null;
	shelterSig = 0;
	nextShelter = 0;
}

/** what is marked wet now, and the meshes with an amount of their own (the Cinematic view dresses the same ones) */
export const wetMarks = () => ({ materials: marked, own: ownMeshes });

// ---- the frame ------------------------------------------------------------------------------------

let brightness = 1;
/** how bright rain reads in this sky, 0.3..1: drops are lit by the air round them, so night rain is dim */
function sceneLight() {
	const p = presetPayload(get(environment));
	const c = new THREE.Color(p?.hemi?.sky ?? '#ffffff');
	const sky = (0.3 * c.r + 0.6 * c.g + 0.1 * c.b) * (p?.hemi?.intensity ?? 0.5);
	return Math.min(1, Math.max(0.3, 0.6 * sky + 0.12 * (p?.sun?.intensity ?? 0)));
}

/** the boot's gate (wetGate.js) calls these by name */
export { runPlayRain, noteWet, noteWetZone } from './wetSources.js';
export const wake = () => {};

/** object -> is it under a roof, by the drawn map, asked twice a second: `goal` the last answer (-1 = none yet), `open` on its way there
 * @type {WeakMap<any, { open: number, goal: number, at: number, next: number }>} */
const roofed = new WeakMap();
const [body, part] = [new THREE.Box3(), new THREE.Box3()];
/** @param {any} o @param {THREE.Box3} to @returns {boolean} whether it has a size */
function boxOf(o, to) {
	const g = o.geometry;
	if (!g?.attributes?.position || g.isInstancedBufferGeometry) return false;
	if (!g.boundingBox) g.computeBoundingBox();
	if (g.boundingBox.isEmpty()) return false;
	to.copy(g.boundingBox).applyMatrix4(o.matrixWorld);
	return Number.isFinite(to.min.x + to.max.x + to.min.y + to.max.y + to.min.z + to.max.z);
}
/** Where an object is asked for a roof: over the middle of it, on top of itself and of what it wears (a hat: a part of the same character that
 * begins on it and goes up from there). Asked at its origin, whatever reached higher than that was its own roof and stayed dry in the rain.
 * @param {any} object @param {any} [everything] objectsGroup: what lies in it by itself is nobody's part @returns {[number, number, number]} */
export function topOf(object, everything = get(objectsGroup)) {
	const e = object.matrixWorld.elements;
	if (!boxOf(object, body)) {
		// a coat is a group of its parts
		body.makeEmpty();
		object.traverse((/** @type {any} */ o) => void (o.isMesh && boxOf(o, part) && body.union(part)));
		if (body.isEmpty()) return [e[12], e[13], e[14]];
	}
	const x = (body.min.x + body.max.x) / 2, z = (body.min.z + body.max.z) / 2, from = body.min.y, gap = 0.1 * (body.max.y - from);
	let top = body.max.y;
	const up = object.parent;
	/** @type {[number, number][]} */
	const worn = [];
	(up && up !== everything && !up.isScene ? up : object).traverse((/** @type {any} */ o) => {
		if (o === object || !o.isMesh || !boxOf(o, part) || part.max.y <= top || part.min.y <= from) return;
		if (part.min.x <= x && part.max.x >= x && part.min.z <= z && part.max.z >= z) worn.push([part.min.y, part.max.y]);
	});
	for (const [low, high] of worn.sort((a, b) => a[0] - b[0])) if (low <= top + gap) top = Math.max(top, high);
	return [x, top, z];
}
/** many chains in the rain share the look at the roofs: one read-back at a time */
let nextLook = 0;
/** A bone chain's spring as wet as its object: what a node or the object itself says, else the rain on it.
 * @template T @param {any} object @param {T} params @returns {T} */
export function soaked(object, params) {
	if (!running) return params;
	let own = null;
	for (let o = object; o && !own; o = o.parent) own = driven.get(o.uuid) ?? wetOf(o.userData?.wet);
	let wet = 0;
	if (WET[0] > 0 && own?.rain !== false) {
		const now = performance.now();
		let r = roofed.get(object);
		if (!r) roofed.set(object, (r = { open: 1, goal: -1, at: now, next: 0 }));
		if (WET[7] !== 1) Object.assign(r, { open: 1, goal: 1 });
		else if (now > r.next && now > nextLook) {
			r.next = now + 500;
			nextLook = now + 30;
			const [x, y, z] = topOf(object);
			const state = r;
			shelteredAt(x, y, z, true).then((under) => {
				const goal = under ? 0 : 1;
				if (state.goal < 0) state.open = goal; // the first answer: that is how it stands already
				state.goal = goal;
			}, () => {});
		}
		// out from under a roof it soaks, and under one it dries, in the rain's own times
		const rain = rainShown(), step = (now - r.at) / 1000;
		if (r.goal >= 0) r.open = r.goal > r.open ? Math.min(r.goal, r.open + step / Math.max(rain?.soak ?? 8, 1e-3)) : Math.max(r.goal, r.open - step / Math.max(rain?.dry ?? 30, 1e-3));
		r.at = now;
		wet = WET[0] * r.open;
	}
	return /** @type {any} */ (wetSpring(/** @type {any} */ (params), Math.max(wet, own?.amount ?? 0)));
}
export const driedOut = () => rainIdle(get(environment).rain, sessionNow());
/** one frame (after everything that poses a roof) @param {any} root objectsGroup */
export function tick(root) {
	lookForWet(root, performance.now());
	tickWet();
}

function tickWet() {
	const rain = rainShown();
	const now = filmWall();
	const idle = rainIdle(rain, now);
	const wetting = writeZones();
	const t = performance.now();
	if (!idle || wetting) last.all = last.any = t;
	else if (owned.size || driven.size) last.any = t;
	else if (!running) return;
	else if (t - last.any > LINGER_MS) return stop();
	if (!running) {
		installWetShader();
		running = true;
	}
	pushDriven();
	const [film, pool] = wetAt(rain, now);
	if (soft < 1) soft = isHeld() || filming() ? 1 : making.size ? soft : Math.min(1, soft + (t - softAt) / SOFT_MS);
	softAt = t;
	WET[0] = film * soft;
	WET[1] = pool * soft;
	WET[2] = (now / 1000) % 1000; // the patterns repeat over whole seconds of this
	WET[3] = rain?.level ?? 0;
	const scene = get(globalScene);
	const tier = shadowTier(get(globalRenderer));
	if (scene) tickRainFall(scene, tier, rain?.fall === false ? 0 : WET[3], brightness, filmMs(t), !!drawer);
	if (scene) tickMirror(get(globalRenderer), scene, tier === 'pc' && !drawer && !!get(globalRenderer)?.isWebGLRenderer && film + pool > 0);
	// an object a node has just taken hold of is wet now, not at the next scan
	if (t < nextScan && (t - scannedAt < SCAN_FLOOR_MS || [...driven.keys()].every((k) => seen.has(k)))) return;
	scannedAt = t;
	seen = new Set(driven.keys());
	nextScan = t + SCAN_MS;
	const renderer = get(globalRenderer);
	if (!renderer) return;
	const wantLow = tier !== 'pc';
	brightness = sceneLight();
	const viewer = get(globalCamera);
	if (scene && viewer && WET[3] > 0) lightRain(scene, eye.setFromMatrixPosition(viewer.matrixWorld));
	if (wantLow !== low) {
		clearMarks();
		low = wantLow;
	}
	const fresh = !marked.size;
	scan(t - last.all <= LINGER_MS && last.all > 0);
	if (fresh && making.size && rain && now - rain.at > CAME_MS && !isHeld()) soft = 0;
	if ((drawer || renderer.isWebGLRenderer) && !idle) shelter(renderer, rain.shelter);
	else WET[7] = 0;
}

function clearMarks() {
	for (const [m, keys] of marked) unmark(m, keys);
	marked = new Map();
}

/** back to the dry scene, byte for byte */
export function stop() {
	running = false;
	stopRainFall();
	stopMirror();
	for (const mesh of ownMeshes.keys()) removeDeformer(mesh, OWN);
	ownMeshes = new Map();
	clearMarks();
	making.clear();
	made = new WeakMap();
	known = new WeakSet();
	WET.fill(0);
	soft = 1;
	forgetMap();
	last.all = 0;
	nextScan = 0;
}

/** the open-ground wetness this screen draws now, and what the runtime holds (tests, the agent's read) */
export function wetDebug() {
	return { film: WET[0], pool: WET[1], rain: WET[3], shelter: WET[7] === 1, low, materials: marked.size, own: ownMeshes.size, zones: [...WET.slice(28, 32)].filter(Boolean).length, running, fall: rainFallDebug(), mirror: mirrorDebug(), ...stats };
}

/** is a world point under something, by the drawn map? @param {number} x @param {number} y @param {number} z @param {boolean} [later] do not hold the frame up for it */
export async function shelteredAt(x, y, z, later = false) {
	const renderer = get(globalRenderer);
	if (!target || !renderer) return false;
	const { readPixels } = await import('../render');
	const u = (x - WET[4]) * WET[6] + 0.5;
	const v = 0.5 - (z - WET[5]) * WET[6];
	if (!(u >= 0 && u < 1 && v >= 0 && v < 1)) return false; // past the map: open sky, as the shader has it
	const height = (y - WET[8]) / WET[9] + 0.25 / WET[9];
	const out = new Uint16Array(4);
	await readPixels(renderer, target, Math.floor(u * target.width), Math.floor(v * target.height), 1, 1, out, { async: later });
	return THREE.DataUtils.fromHalfFloat(out[0]) > height;
}
