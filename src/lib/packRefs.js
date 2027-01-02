import { embeddedOnlyManager, checkGltf, noteRefusedFetch } from './loadGuard.js';
// @ts-ignore - no bundled three type declarations (project-wide)
import * as THREE from 'three';
import { createGltfLoader } from './gltfLoader';
import { writable, get } from 'svelte/store';
import { objectsGroup, pokeScene, globalRenderer, globalCamera, globalScene } from '../stores/sceneStore';
import { PACKS_BASE } from './packs';
import { hashBytes } from './explorer';
import { schedule, within, WARM_WAIT_MS } from './sceneLoader';
import { registerMetricSource } from './sceneBudget';
import {
	noteAttempt,
	noteBytes,
	noteParsing,
	noteRetryWait,
	noteFailed,
	noteDone,
	loadOf,
	describeLoadError,
	currentStuckMs,
	HttpError,
	StallError,
	RETRY_DELAYS,
	STALL_ABORT_FACTOR
} from './loadStates';
import { drawPlaceholders as drawPlaceholderBoxes, placeholderBoxOf, setRetryAllHook } from './placeholders';
import { cachedPackBuffer, putPackBuffer, fetchPackBuffer } from './packCache';
import { measureDims, rememberDims } from './placementDims';
import { viewOwnsFrame } from './render/view.js';
import { hairPart } from './arrayTick.js';
import { createRenderTarget } from './render/renderTargets.js'; // 101 F3: the one factory
import { NUMBER_PARAMS, BOOL_PARAMS, COLOR_PARAMS } from './materialParamRules.js';

// 30c — KIT REFERENCES: a pack piece in a scene is a REFERENCE, not a copy.
//
// THE MEASUREMENT this module exists for: one placed `WallStone` (a 0.84 MB GLB from the
// architecture kit) serialized through `buildSessionPayload` as a 7.9 MB toJSON element —
// its three 1024² JPEGs come back as PNG data URLs (3.3 + 2.3 + 1.9 MB) — and 5.9 MB
// zipped. `objects` is one toJSON() PER top-level child, so two copies of one wall share
// nothing, and a castle of ~100 kit pieces would be a ~600 MB file. The wire has the same
// shape (a session load sends each element; a placement sends each mesh as a GLTF).
//
// So a piece placed from a pack carries WHERE IT CAME FROM:
//   userData.packRef = {pack, item, path, hash, kids}
// `path` is relative to PACKS_BASE (an absolute URL passes through — the Khronos rows),
// `hash` is the content hash of the bytes it was built from, `kids` the uuids of its
// descendants in traverse order (so every peer rebuilds the same child uuids). A save, a
// session-load broadcast and a late joiner's sync write a PRISTINE piece as a STUB: an
// empty Group with the root's uuid, transform and userData plus `packStub: true`. Every
// peer (and the loader of a file) REFILLS a stub from the pack URL — fetched and parsed
// once per piece, and every copy shares its textures, so twelve walls upload three
// textures instead of thirty-six.
//
// PRISTINE is measured, never assumed: a piece whose descendants differ from the file it
// came from (a mesh edit, a new colour, a dropped texture, a moved child) is written in
// full exactly as before — `fingerprintOf` over the descendants' structure, geometry
// checksums, material parameters and an 8×8 sample of every texture, compared against the
// same fingerprint of the parsed file. Only the ROOT's own transform, name and userData
// are free, and those ride the stub.
//
// AN OLDER BUILD reading a stub gets an empty group where the piece was (nothing throws);
// a peer that cannot reach the pack keeps the stub, says so once, and SAVES it back as a
// stub — a reference is never silently turned into nothing.
//
// A LEAF: three + its loaders, svelte/store, two stores, packs (for PACKS_BASE) and
// explorer (for the one content hash) — both leaves themselves. sessions and
// commandsHandler import this; nothing here reaches back.

/**
 * @typedef {{pack: string, item: string, path: string, hash?: string, kids?: string[], box?: number[]}} PackRef
 */

/** How many refills are in flight — the author script and the suite wait on it.
 * @type {import('svelte/store').Writable<number>} */
export const packRefsPending = writable(0);

/** url -> the parsed file ({hash, scene}); a failure is forgotten so a retry can win
 * @type {Map<string, Promise<{hash: string, scene: any}>>} */
const templates = new Map();
/** content hash -> the fingerprint of a pristine copy
 * @type {Map<string, {key: string, samples: (number[] | null)[], origins?: (string | null)[]}>} */
const fingerprints = new Map();
/** image-bytes key -> the ONE texture every piece painted with those bytes uses
 * @type {Map<string, any>} */
const sharedTextures = new Map();
/** root uuid -> its refill, so two scans never fill one root twice
 * @type {Map<string, Promise<boolean>>} */
const filling = new Map();
/** urls already reported as unreachable (one toast per piece, not per copy) */
const reported = new Set();

/** @param {any} object @returns {PackRef | null} */
export function packRefOf(object) {
	const ref = object?.userData?.packRef;
	return ref && typeof ref.path === 'string' && ref.path ? ref : null;
}

/** Where a reference's bytes live. @param {PackRef} ref */
export function packRefUrl(ref) {
	return packAddress(ref?.path);
}

/** Where pack files may come from besides the packs CDN: the upstream repo the pack lists point
 * their sample models at. A reference arrives with scenes and with peers' objects, so an address
 * outside these is not fetched. */
const PACK_UPSTREAMS = ['https://raw.githubusercontent.com/KhronosGroup/glTF-Sample-Assets/'];

/** Extra pack sources a test adds through the debug hook (a local file server); empty outside tests. @type {string[]} */
const testSources = [];

/**
 * Test seam (through the opt-in debug hook only): treat `origin` as a pack source, so a suite can
 * serve pack files from its own local server.
 * @param {string} origin like `https://host:port`
 */
export function allowPackSourceForTest(origin) {
	const prefix = new URL(origin).origin + '/';
	if (!testSources.includes(prefix)) testSources.push(prefix);
}

/** The packs repo at ANY ref (a scene saved against `@format-1` still loads under `@main`). */
function packsRepoPrefix() {
	const base = String(PACKS_BASE).replace(/\/+$/, '');
	const at = base.indexOf('@');
	return at > 0 ? base.slice(0, at + 1) : base + '/';
}

/** @param {string} url */
function isPackSource(url) {
	let href;
	try {
		const parsed = new URL(url);
		if (parsed.username || parsed.password) return false;
		href = parsed.href;
	} catch {
		return false;
	}
	let base = packsRepoPrefix();
	try {
		base = new URL(base, typeof location !== 'undefined' ? location.href : undefined).href;
	} catch {
		/* keep it as written */
	}
	// this page's own server (bundled packs under /library/, a dev or exported build) is not outside
	const own = typeof location !== 'undefined' && location.origin && location.origin !== 'null' ? location.origin + '/' : null;
	return href.startsWith(base) || (!!own && href.startsWith(own)) || PACK_UPSTREAMS.some((prefix) => href.startsWith(prefix)) || testSources.some((prefix) => href.startsWith(prefix));
}

/**
 * The address of a pack file from a reference path: relative to PACKS_BASE, or an absolute
 * address under a pack source. Anything else (another server, a path that climbs out of the
 * packs folder) becomes an empty data URL, which fails to load like a missing file.
 * @param {unknown} path @returns {string}
 */
export function packAddress(path) {
	if (typeof path !== 'string' || !path) return 'data:,';
	if (/^[a-z][a-z0-9+.-]*:/i.test(path)) {
		if (/^https?:\/\//i.test(path) && isPackSource(path)) return path;
		noteRefusedFetch('file', 'pack');
		return 'data:,';
	}
	let decoded = path;
	try {
		decoded = decodeURIComponent(path);
	} catch {
		/* a stray % — checked as written */
	}
	if (/\\|(^|\/)\.\.(\/|$)|^\/\//.test(decoded)) {
		noteRefusedFetch('file', 'pack');
		return 'data:,';
	}
	return String(PACKS_BASE).replace(/\/+$/, '') + '/' + path.replace(/^\/+/, '');
}

/**
 * The reference for a pack item fetched from `url`: relative to PACKS_BASE when it lives
 * there (so a scene follows the pack to whatever ref the build serves), absolute otherwise.
 * @param {string} url @param {{pack?: string, item?: string}} [names]
 * @returns {PackRef | null}
 */
export function packRefFromUrl(url, names = {}) {
	if (!url || typeof url !== 'string') return null;
	const base = String(PACKS_BASE).replace(/\/+$/, '') + '/';
	let path = url;
	if (url.startsWith(base)) path = url.slice(base.length);
	else if (!/^https?:\/\//.test(url)) return null;
	const pack = names.pack || (path === url ? '' : path.split('/')[0]) || 'pack';
	const item = names.item || (path.split('/').pop() ?? '').replace(/\.\w+$/, '') || 'item';
	return { pack, item, path };
}

const createLoader = () => createGltfLoader(embeddedOnlyManager('library', 'pack'));

/**
 * The bytes of every IMAGE in a GLB, by glTF image index — read from the file's own JSON
 * chunk, because the parsed texture no longer knows them. Empty for a .gltf or anything
 * unexpected (sharing is an optimisation; nothing depends on it).
 * @param {ArrayBuffer} buffer @returns {Uint8Array[]}
 */
function glbImages(buffer) {
	try {
		const view = new DataView(buffer);
		if (view.getUint32(0, true) !== 0x46546c67) return [];
		const jsonLength = view.getUint32(12, true);
		const json = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 20, jsonLength)));
		const binStart = 20 + jsonLength + 8;
		return (json.images ?? []).map((/** @type {any} */ image) => {
			const bv = json.bufferViews?.[image.bufferView];
			return bv ? new Uint8Array(buffer, binStart + (bv.byteOffset ?? 0), bv.byteLength) : new Uint8Array();
		});
	} catch {
		return [];
	}
}

const MAP_SLOTS = ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'emissiveMap', 'aoMap', 'alphaMap', 'bumpMap', 'displacementMap', 'lightMap'];

/**
 * One texture per distinct IMAGE across every kit piece: the architecture kit's six
 * sandstone walls carry byte-identical JPEGs, so without this each wall variant uploaded
 * its own three. Keyed by the image bytes' hash plus everything that makes two textures
 * of one image differ (colour space, sampler, channel, flip).
 * @param {any} gltf @param {ArrayBuffer} buffer
 */
async function shareTextures(gltf, buffer) {
	const images = glbImages(buffer);
	if (!images.length) return;
	const json = gltf.parser?.json;
	/** @type {string[]} */
	const imageKeys = await Promise.all(
		images.map(async (bytes) => (bytes.byteLength ? hashBytes(bytes.slice().buffer) : ''))
	);
	gltf.scene.traverse((/** @type {any} */ node) => {
		if (!node.isMesh) return;
		for (const material of Array.isArray(node.material) ? node.material : [node.material]) {
			for (const slot of MAP_SLOTS) {
				const texture = material?.[slot];
				if (!texture) continue;
				const index = gltf.parser?.associations?.get(texture)?.textures;
				const source = index == null ? undefined : json?.textures?.[index]?.source;
				const imageKey = source == null ? '' : imageKeys[source];
				if (!imageKey) continue;
				const key = [imageKey, texture.colorSpace, texture.wrapS, texture.wrapT, texture.magFilter, texture.minFilter, texture.channel, texture.flipY].join('|');
				const shared = sharedTextures.get(key);
				if (shared && shared !== texture) {
					material[slot] = shared;
					texture.dispose();
				} else if (!shared) sharedTextures.set(key, texture);
			}
		}
	});
}

/**
 * 36 U9: the bytes of `url`, read as a STREAM so every chunk reports progress (the
 * placeholder's fill level) and re-arms a silence watchdog: no byte for `STALL_ABORT_FACTOR`
 * x the stuck setting abandons the attempt with a StallError (it is then retried) — a socket
 * that simply stops would otherwise hold its piece amber forever.
 * @param {string} url @param {{abort: ((reason?: any) => void) | null}} control
 * @returns {Promise<ArrayBuffer>}
 */
async function fetchWithProgress(url, control) {
	const controller = new AbortController();
	/** @type {any} */
	let watchdog = null;
	let abandoned = false;
	const stallMs = () => currentStuckMs() * STALL_ABORT_FACTOR;
	const arm = () => {
		clearTimeout(watchdog);
		watchdog = setTimeout(() => {
			abandoned = true;
			controller.abort();
		}, stallMs());
	};
	control.abort = (reason) => controller.abort(reason);
	// 39 P5: a downloaded pack file is read from the pack cache — no network, no watchdog
	const held = await cachedPackBuffer(url);
	if (held) {
		control.abort = null;
		noteBytes(url, held.byteLength, held.byteLength);
		return held;
	}
	arm();
	onNetwork.add(url);
	try {
		const res = await fetch(url, { signal: controller.signal });
		if (!res.ok) throw new HttpError(res.status);
		const total = Number(res.headers.get('content-length')) || 0;
		noteBytes(url, 0, total);
		if (!res.body || typeof res.body.getReader !== 'function') {
			const buffer = await res.arrayBuffer();
			noteBytes(url, buffer.byteLength, total || buffer.byteLength);
			void putPackBuffer(url, buffer, res.headers.get('content-type') || undefined);
			return buffer;
		}
		const reader = res.body.getReader();
		/** @type {Uint8Array[]} */
		const chunks = [];
		let loaded = 0;
		for (;;) {
			const { done, value } = await reader.read();
			if (done) break;
			chunks.push(value);
			loaded += value.byteLength;
			noteBytes(url, loaded, total);
			arm();
		}
		const out = new Uint8Array(loaded);
		let at = 0;
		for (const chunk of chunks) {
			out.set(chunk, at);
			at += chunk.byteLength;
		}
		void putPackBuffer(url, out.buffer, res.headers.get('content-type') || undefined);
		return out.buffer;
	} catch (error) {
		if (abandoned) throw new StallError(stallMs());
		throw error;
	} finally {
		onNetwork.delete(url);
		clearTimeout(watchdog);
		control.abort = null;
	}
}

// late-joiner-big-scene-meshes-slow: THE REFILL IS A DRAIN TOO. A joiner of the Tavern gets its 354 kit pieces as
// stubs in one burst and then refills them from 60 pack files: a cache read, a hash, a parse, texture uploads,
// program warms and a copy per piece, all short tasks on the main thread. On a device whose frame is slow (measured:
// software GL, ~350 ms a frame) a frame ran between every two of those tasks, so the refill had a few percent of
// the thread and took 45-65 s; with drawing held back it takes ~10 s. The governor's ingest draw gap already
// answers this for objects that arrive from a peer; this is its reading for kit pieces: the pieces whose file is in
// THIS PAGE's hands. A file on the network (or waiting to retry) is not counted: drawing costs a download nothing,
// and an offline device must not drop to one frame a second while it waits.
/** the pack files being downloaded or waiting for another attempt @type {Set<string>} */
const onNetwork = new Set();
/** pack file url -> the stubs waiting on it @type {Map<string, number>} */
const fillsByUrl = new Map();

/** kit pieces being refilled whose pack file is not waiting on the network */
export function refillBacklog() {
	let n = 0;
	for (const [url, count] of fillsByUrl) if (!onNetwork.has(url)) n += count;
	return n;
}
registerMetricSource('refillLeft', refillBacklog);

/** url -> the live attempt's handles: abort the fetch / cut a backoff wait short
 * @type {Map<string, {abort: ((reason?: any) => void) | null, wake: (() => void) | null, manual: boolean}>} */
const controls = new Map();

/** the wait between two attempts, cut short by a manual Retry @param {number} ms @param {{wake: (() => void) | null}} control
 * @param {string} [url] the pack file that waits (not counted as refill work meanwhile) */
function backoff(ms, control, url) {
	return new Promise((resolve) => {
		const timer = setTimeout(done, ms);
		if (url) onNetwork.add(url);
		function done() {
			clearTimeout(timer);
			control.wake = null;
			if (url) onNetwork.delete(url);
			resolve(true);
		}
		control.wake = done;
	});
}

/** 39: the templates that have FINISHED parsing — "decoded in memory" for the placement ghost
 * (a sync read, so the ghost never waits on a promise to pick its tier)
 * @type {Map<string, {hash: string, scene: any}>} */
const readyTemplates = new Map();

/** The parsed template of `url` if it is already in memory, else null. @param {string} url */
export function peekPackTemplate(url) {
	return readyTemplates.get(url) ?? null;
}

/** Is a parse of `url` in flight or done? @param {string} url */
export function packTemplateStarted(url) {
	return templates.has(url);
}

/** Thrown by loadPackTemplate for a file with clips (it replicates as bytes, never a reference). */
export class AnimatedRefError extends Error {
	constructor() {
		super('animated models are not referenced');
		this.animated = true;
	}
}

/**
 * Fetch + parse a pack file ONCE per url, and register the fingerprint of a pristine copy
 * under the hash of the bytes actually fetched. 36 U9: a failed fetch is retried three times
 * (1 / 3 / 9 s) when retrying can help (loadStates.describeLoadError decides), and every
 * phase is published per url for the placeholders.
 * @param {string} url @returns {Promise<{hash: string, scene: any}>}
 */
export function loadPackTemplate(url) {
	let job = templates.get(url);
	if (!job) {
		const control = { abort: /** @type {any} */ (null), wake: /** @type {any} */ (null), manual: false };
		controls.set(url, control);
		job = (async () => {
			for (let attempt = 0; ; attempt++) {
				noteAttempt(url, attempt);
				/** @type {ArrayBuffer} */
				let buffer;
				try {
					buffer = await fetchWithProgress(url, control);
				} catch (error) {
					const info = describeLoadError(error);
					// a manual Retry aborted this attempt on purpose: start over at once
					if (control.manual) {
						control.manual = false;
						attempt = -1;
						continue;
					}
					if (info.retryable && attempt < RETRY_DELAYS.length) {
						noteRetryWait(url, info, RETRY_DELAYS[attempt]);
						await backoff(RETRY_DELAYS[attempt], control, url);
						if (control.manual) {
							control.manual = false;
							attempt = -1;
						}
						continue;
					}
					noteFailed(url, info);
					throw error;
				}
				try {
					noteParsing(url);
					const hash = await hashBytes(buffer);
					if (!checkGltf(buffer, 'library', 'pack', { uris: false })) throw new Error('model refused by the load check');
					/** @type {any} */
					const gltf = await new Promise((resolve, reject) => createLoader().parse(buffer, '', resolve, reject));
					// 39 P4: what the file IS, for a row that did not say (an old pack, a Khronos row)
					const animated = !!gltf.animations?.length;
					const dims = measureDims(gltf.scene, { bytes: buffer.byteLength, animated });
					if (dims) void rememberDims(url, dims);
					// an animated rig replicates as its BYTES (animatedImports) — never a reference
					if (animated) throw new AnimatedRefError();
					await shareTextures(gltf, buffer);
					const scene = gltf.scene;
					scene.updateMatrixWorld(true);
					fingerprints.set(hash, fingerprintOf(scene));
					await warmTemplate(scene);
					noteDone(url);
					readyTemplates.set(url, { hash, scene });
					return { hash, scene };
				} catch (error) {
					noteFailed(url, describeLoadError(error));
					throw error;
				}
			}
		})();
		templates.set(url, job);
		job.catch(() => (templates.delete(url), readyTemplates.delete(url))).finally(() => {
			if (controls.get(url) === control) controls.delete(url);
		});
	}
	return job;
}

/** url -> a parsed LOD level file (33). Kept apart from `templates`: a level is never a
 * reference target, so it registers no fingerprint, and an ANIMATED item's level (a door's
 * leaf) is fine here — only its geometry is used.
 * @type {Map<string, Promise<any>>} */
const levelFiles = new Map();

/**
 * Fetch + parse a pack LOD file ONCE per url (textures shared with the kit through the same
 * image-bytes key). Resolves the parsed scene; a failure is forgotten so a retry can win.
 * @param {string} url @returns {Promise<any>}
 */
export function loadPackFile(url) {
	let job = levelFiles.get(url);
	if (!job) {
		job = (async () => {
			// 39 P5: an item's LOD files are part of its download (the pack cache)
			const buffer = await fetchPackBuffer(url);
			if (!checkGltf(buffer, 'library', 'pack', { uris: false })) throw new Error('model refused by the load check');
			/** @type {any} */
			const gltf = await new Promise((resolve, reject) => createLoader().parse(buffer, '', resolve, reject));
			await shareTextures(gltf, buffer);
			gltf.scene.updateMatrixWorld(true);
			return gltf.scene;
		})();
		levelFiles.set(url, job);
		job.catch(() => levelFiles.delete(url));
	}
	return job;
}

/** a 1x1 target that stands in for the composer's while compiling @type {any} */
let warmTarget = null;

/**
 * 33 L1: upload a piece's textures and link its programs BEFORE its copies are on screen.
 * Otherwise the first frame that draws a new piece does both inside the render call — on a
 * phone that one frame was the longest task of a whole load. `initTexture` is one upload per
 * scheduled slice; the programs go through `warmPrograms`.
 * @param {any} scene
 */
async function warmTemplate(scene) {
	/** @type {any} */
	const renderer = get(globalRenderer);
	if (!renderer || renderer.xr?.isPresenting) return;
	const textures = new Set();
	scene.traverse((/** @type {any} */ node) => {
		if (!node.isMesh) return;
		for (const material of Array.isArray(node.material) ? node.material : [node.material])
			for (const slot of MAP_SLOTS) if (material?.[slot]) textures.add(material[slot]);
	});
	try {
		for (const texture of textures) await schedule(() => renderer.initTexture(texture));
	} catch {
		/* the first frame uploads instead */
	}
	await warmPrograms(scene);
}

/**
 * 33 L1: compile every material under `root` for the live scene, and take each program's FIRST
 * USE, all a slice at a time — so the frames that follow find their programs linked.
 *
 * BOTH variants: three keys a program by its OUTPUT too — drawn straight to the canvas it
 * tone-maps and encodes sRGB, drawn into a render target (the post-processing composer: the
 * editor's outline, the scene look) it does neither, and Outline.svelte switches between the
 * two per frame. One BATCH of twins per slice (a whole-scene `compile` is itself a long task).
 * Then `getUniforms` per program: three reads the link result there, and without the
 * parallel-compile extension that read WAITS for the link — measured as 100-270 ms of first-use
 * links inside the first frame that drew a loaded scene, with the programs already created. It
 * is a cached no-op for a program already used. Best effort: a failure means the first frame
 * compiles, as it always did.
 * @param {any} root @param {Set<any>} [but] meshes and programs that are made elsewhere
 */
export async function warmPrograms(root, but) {
	/** @type {any} */
	const renderer = get(globalRenderer);
	const camera = get(globalCamera);
	const target = get(globalScene) ?? null;
	if (!renderer || !camera || !root || renderer.xr?.isPresenting || typeof renderer.compile !== 'function') return;
	/** @type {any[]} */
	const drawables = [];
	root.traverse((/** @type {any} */ node) => {
		if ((node.isMesh || node.isLine || node.isPoints || node.isSprite) && node.material && !but?.has(node)) drawables.push(node);
	});
	// BATCHED through TWINS. `compile(object, camera, scene)` walks the whole target scene for its
	// lights on every call, so one call per mesh was quadratic (1200 meshes = 1200 walks of 1200
	// nodes). A plain mesh's program depends on its material, geometry attributes and the
	// scene, not on which Object3D holds them — so a throwaway Mesh sharing the SAME geometry and
	// material prepares the real material, and a batch of them compiles in one walk. Skinned and
	// instanced meshes (whose object IS part of the key) and anything else compile as themselves.
	const BATCH = 48;
	/** @type {any[][]} */
	const batches = [];
	/** @type {any[]} */
	let twins = [];
	for (const node of drawables) {
		if (node.isMesh && !node.isSkinnedMesh && !node.isInstancedMesh && !node.isBatchedMesh && node.constructor === THREE.Mesh) {
			twins.push(node);
			if (twins.length === BATCH) {
				batches.push(twins);
				twins = [];
			}
		} else batches.push([node]);
	}
	if (twins.length) batches.push(twins);
	try {
		if (!warmTarget) warmTarget = createRenderTarget(1, 1);
		for (const batch of batches)
			await schedule(() => {
				/** @type {any} */
				let subject = batch[0];
				if (batch.length > 1 || batch[0].constructor === THREE.Mesh) {
					subject = new THREE.Group();
					for (const node of batch) {
						const twin = new THREE.Mesh(node.geometry, node.material);
						twin.matrixAutoUpdate = false;
						subject.add(twin);
					}
				}
				renderer.compile(subject, camera, target);
				const previous = renderer.getRenderTarget();
				renderer.setRenderTarget(warmTarget);
				try {
					renderer.compile(subject, camera, target);
				} finally {
					renderer.setRenderTarget(previous);
				}
			});
		for (const program of [...(renderer.info?.programs ?? [])]) {
			if (but?.has(program) || program.cacheKey?.includes('hairstrands')) continue; // the scene does not wait for its hair
			while (program.isReady?.() === false) await new Promise((r) => setTimeout(r, 8)); // read before that, it is waited for right here
			await schedule(() => program.getUniforms?.());
		}
	} catch {
		/* the first frame compiles instead */
	}
}

/** a scene that is ready waits this much longer for the painted scalps of its heads, then it is shown without them */
const SCALPS_MS = 1000;
/** The programs of the objects a load built, long hair's with them (hair/hairRuntime.js readyHair), before the viewport draws them.
 * @param {any} group objectsGroup */
export async function warmObjects(group) {
	let hairy = false;
	group?.traverse((/** @type {any} */ o) => void (hairy ||= !!o.userData?.hair));
	/** @type {any} */
	let hair = null;
	if (hairy && !viewOwnsFrame() && !(/** @type {any} */ (get(globalRenderer))?.xr?.isPresenting)) {
		if (!warmTarget) warmTarget = createRenderTarget(1, 1);
		hair = await within(import('./hair/hairRuntime.js').then((m) => m.readyHair(group, get(globalRenderer), get(globalCamera), warmTarget)).catch(() => null), WARM_WAIT_MS);
	}
	if (hairy && viewOwnsFrame()) await within(Promise.resolve(hairPart()), WARM_WAIT_MS); // the Cinematic view prepares none of it here, but its heads are never bald
	await within(warmPrograms(group, hair?.but), WARM_WAIT_MS);
	if (hair && !(await within(hair.made.then(() => true), SCALPS_MS))) hair.bare();
}

// ---- the fingerprint ---------------------------------------------------------

/** Seven significant digits, and anything under 1e-6 is zero — a GLTF round trip turns a
 * rotation matrix's -1.14e-9 into -1.42e-9, which is the same matrix.
 * @param {number} v */
const num = (v) =>
	typeof v === 'number' && Number.isFinite(v) ? (Math.abs(v) < 1e-6 ? 0 : Number(v.toPrecision(7))) : String(v);

/** Two weighted sums over a typed array — equal arrays give equal sums, and a moved
 * vertex moves the second one even when it keeps the first.
 * @param {ArrayLike<number>} array */
function checksum(array) {
	let a = 0;
	let b = 0;
	for (let i = 0; i < array.length; i++) {
		a += array[i];
		b += array[i] * ((i % 251) + 1);
	}
	return num(a) + '/' + num(b);
}

/** @param {any} geometry */
function geometryKey(geometry) {
	// NOT cached (33 L1 tried a cache keyed by buffer versions and pack-refs caught it): an
	// in-place vertex move that has not been flagged needsUpdate yet would read as pristine and
	// save an EDITED piece as a stub, i.e. lose the edit on reload. Correctness over the
	// checksum's cost — which is still a fraction of the full-geometry export it replaced.
	if (!geometry?.attributes) return '-';
	const names = Object.keys(geometry.attributes).sort();
	const parts = names.map((name) => {
		const attr = geometry.attributes[name];
		return name + ':' + attr.itemSize + ':' + attr.count + ':' + (attr.normalized ? 1 : 0) + ':' + checksum(attr.array);
	});
	const index = geometry.index ? 'i' + geometry.index.count + ':' + checksum(geometry.index.array) : 'noindex';
	const groups = (geometry.groups ?? []).map((/** @type {any} */ g) => g.start + '+' + g.count + '@' + (g.materialIndex ?? 0)).join(';');
	return parts.join(',') + '|' + index + '|' + groups;
}

/** 8×8 RGBA of a texture's image, cached per image. Null when it cannot be read (no
 * canvas, a tainted or odd image) — then the texture is compared by its shape alone.
 * @type {WeakMap<any, number[] | null>} */
const samples = new WeakMap();
/** @param {any} texture @returns {number[] | null} */
function textureSample(texture) {
	const image = texture?.image;
	if (!image || typeof image !== 'object') return null;
	if (samples.has(image)) return samples.get(image) ?? null;
	/** @type {number[] | null} */
	let out = null;
	try {
		if (typeof document !== 'undefined' && (image.width ?? 0) > 0) {
			const canvas = document.createElement('canvas');
			canvas.width = 8;
			canvas.height = 8;
			const ctx = canvas.getContext('2d', { willReadFrequently: true });
			if (ctx) {
				ctx.drawImage(image, 0, 0, 8, 8);
				out = Array.from(ctx.getImageData(0, 0, 8, 8).data);
			}
		}
	} catch {
		out = null;
	}
	samples.set(image, out);
	return out;
}

/** @param {any} texture */
function textureKey(texture) {
	if (!texture) return '-';
	const image = texture.image ?? {};
	return [
		(image.width ?? '?') + 'x' + (image.height ?? '?'),
		texture.flipY ? 1 : 0,
		texture.wrapS,
		texture.wrapT,
		num(texture.repeat?.x) + ',' + num(texture.repeat?.y),
		num(texture.offset?.x) + ',' + num(texture.offset?.y),
		num(texture.rotation),
		texture.channel ?? 0
	].join(':');
}

/** @param {any} color */
const colorKey = (color) => (color?.getHexString ? color.getHexString() : '-');

/** every other value the material editor can set, so an edit to any of them is an edit to the piece */
const MORE_PARAMS = [...Object.keys(NUMBER_PARAMS), ...BOOL_PARAMS, ...COLOR_PARAMS].filter(
	(key) => !['color', 'roughness', 'metalness', 'emissive', 'emissiveIntensity', 'opacity', 'transparent', 'alphaTest', 'vertexColors', 'flatShading', 'wireframe', 'envMapIntensity'].includes(key)
);

/** what somebody set on a PART of the piece (physics, a note of its own): the root's data rides the stub, a part's does
 * not. Runtime marks (`__`) are no content, and a shadow switched off on the whole piece comes back with the root.
 * A `name` that only repeats the part's own name says nothing (a trip through a file adds it; the name is in the line
 * already), and `gltfPrimitive` is where the file had the part, which not every reader notes: sameFingerprint compares it.
 * @param {any} node @param {any} root */
function partDataKey(node, root) {
	const data = Object.entries(node.userData ?? {}).filter(
		([key, value]) => !key.startsWith('__') && value !== undefined && key !== 'gltfPrimitive' && !(key === 'name' && value === node.name) && !(key === 'shadow' && (value !== false || root.userData?.shadow === false))
	);
	if (!data.length) return '';
	try {
		return '|' + JSON.stringify(data.sort((a, b) => (a[0] < b[0] ? -1 : 1)));
	} catch {
		return '|?';
	}
}

/** @param {any} material @param {(number[] | null)[]} sink */
function materialKey(material, sink) {
	if (!material) return '-';
	const head = [
		material.type,
		colorKey(material.color),
		num(material.roughness),
		num(material.metalness),
		colorKey(material.emissive),
		num(material.emissiveIntensity),
		num(material.opacity),
		material.transparent ? 1 : 0,
		material.side,
		num(material.alphaTest),
		material.vertexColors ? 1 : 0,
		material.flatShading ? 1 : 0,
		material.wireframe ? 1 : 0,
		num(material.normalScale?.x) + ',' + num(material.normalScale?.y),
		num(material.envMapIntensity),
		...MORE_PARAMS.filter((key) => key in material).map((key) => key + '=' + (material[key]?.isColor ? colorKey(material[key]) : num(material[key])))
	].join(',');
	const maps = MAP_SLOTS.map((slot) => {
		const texture = material[slot];
		if (texture) sink.push(textureSample(texture));
		return slot + '=' + textureKey(texture);
	}).join(',');
	return head + '|' + maps;
}

/**
 * What must match for a copy to be the file it came from: every DESCENDANT's type, name,
 * visibility and local matrix, each mesh's geometry and material(s), plus texture samples
 * (compared with a tolerance, because an autosave round trip re-encodes the JPEGs). The
 * root itself is excluded — its transform, name and userData are the placement and ride
 * the stub.
 * @param {any} root @returns {{key: string, samples: (number[] | null)[], origins?: (string | null)[]}}
 */
export function fingerprintOf(root) {
	/** @type {(number[] | null)[]} */
	const sink = [];
	/** @type {string[]} */
	const lines = [];
	/** @type {(string | null)[]} */
	const origins = [];
	root.traverse((/** @type {any} */ node) => {
		if (node === root) return;
		origins.push(node.userData?.gltfPrimitive === undefined ? null : JSON.stringify(node.userData.gltfPrimitive));
		let line = node.type + ':' + node.name + ':' + (node.visible ? 1 : 0) + ':' + node.matrix.elements.map(num).join(',') + partDataKey(node, root);
		if (node.isMesh || node.isLine || node.isPoints) {
			line += '|' + geometryKey(node.geometry);
			const materials = Array.isArray(node.material) ? node.material : [node.material];
			line += '|' + materials.map((/** @type {any} */ m) => materialKey(m, sink)).join('||');
		}
		lines.push(line);
	});
	return { key: lines.join('\n'), samples: sink, origins };
}

/** Mean absolute difference per channel under which two samples are one image. */
const SAMPLE_TOLERANCE = 10;

/** @param {{key: string, samples: (number[] | null)[], origins?: (string | null)[]}} a @param {{key: string, samples: (number[] | null)[], origins?: (string | null)[]}} b */
export function sameFingerprint(a, b) {
	if (!a || !b || a.key !== b.key || a.samples.length !== b.samples.length) return false;
	// noted on one side only = another reader; noted on both and different = another part of the file
	if (a.origins?.some((from, i) => from !== null && (b.origins?.[i] ?? null) !== null && from !== b.origins?.[i])) return false;
	for (let i = 0; i < a.samples.length; i++) {
		const x = a.samples[i];
		const y = b.samples[i];
		if (!x || !y) continue; // unreadable on one side: the shape key already matched
		if (x.length !== y.length) return false;
		let diff = 0;
		for (let k = 0; k < x.length; k++) diff += Math.abs(x[k] - y[k]);
		if (diff / x.length > SAMPLE_TOLERANCE) return false;
	}
	return true;
}

/** The uuids of a root's descendants in traverse order. @param {any} root */
function descendantUuids(root) {
	/** @type {string[]} */
	const out = [];
	root.traverse((/** @type {any} */ node) => {
		if (node !== root) out.push(node.uuid);
	});
	return out;
}

/**
 * 33 L1: a piece's bounds in its ROOT's own frame, [minX, minY, minZ, maxX, maxY, maxZ] to
 * the millimetre — carried on the reference (`packRef.box`) so a stub can be drawn as a grey
 * block while its pack file is still on its way. Additive: a reference without one simply
 * shows nothing until it fills, which is how every file written before 1.19 behaves.
 * @param {any} root @returns {number[] | undefined}
 */
function boxOf(root) {
	const box = new THREE.Box3();
	const part = new THREE.Box3();
	root.updateWorldMatrix(true, true);
	const toRoot = new THREE.Matrix4().copy(root.matrixWorld).invert();
	const m = new THREE.Matrix4();
	root.traverse((/** @type {any} */ node) => {
		if (!node.isMesh || !node.geometry) return;
		if (!node.geometry.boundingBox) node.geometry.computeBoundingBox();
		part.copy(node.geometry.boundingBox).applyMatrix4(m.multiplyMatrices(toRoot, node.matrixWorld));
		box.union(part);
	});
	if (box.isEmpty()) return undefined;
	const r = (/** @type {number} */ v) => Math.round(v * 1000) / 1000;
	return [r(box.min.x), r(box.min.y), r(box.min.z), r(box.max.x), r(box.max.y), r(box.max.z)];
}

/**
 * Stamp a freshly imported pack piece BEFORE it replicates: its reference, its children's
 * uuids, and — since it IS the file right now — the pristine fingerprint for its hash.
 * @param {any} root @param {PackRef} ref @param {string} hash the bytes it was parsed from
 */
export function stampPackRef(root, ref, hash) {
	if (!root || !ref) return;
	root.updateMatrixWorld(true);
	root.userData = { ...(root.userData ?? {}), packRef: { pack: ref.pack, item: ref.item, path: ref.path, hash, kids: descendantUuids(root), box: boxOf(root) } };
	if (hash && !fingerprints.has(hash)) fingerprints.set(hash, fingerprintOf(root));
}

/**
 * Is this object a reference that can travel as a stub? A hollow stub (not refilled yet,
 * or its pack was unreachable) always is; a filled one only when it still IS the file.
 * @param {any} object @returns {boolean}
 */
export function isPristinePackRef(object) {
	const ref = packRefOf(object);
	if (!ref) return false;
	if (object.userData.packStub) return object.children.length === 0;
	const fingerprint = ref.hash ? fingerprints.get(ref.hash) : null;
	if (!fingerprint) return false;
	object.updateMatrixWorld(true);
	return sameFingerprint(fingerprint, fingerprintOf(object));
}

/**
 * The stub: an empty Group carrying the root's identity, transform and userData, as a
 * toJSON element — the shape `objects` and the `object` message already carry, so an
 * older reader parses it into an empty group rather than failing.
 * @param {any} root @returns {any}
 */
export function stubElementOf(root) {
	const ref = /** @type {PackRef} */ (packRefOf(root));
	const hollow = new THREE.Group();
	hollow.uuid = root.uuid;
	hollow.name = root.name;
	hollow.position.copy(root.position);
	hollow.quaternion.copy(root.quaternion);
	hollow.scale.copy(root.scale);
	hollow.visible = root.visible;
	hollow.renderOrder = root.renderOrder;
	hollow.layers.mask = root.layers.mask;
	const kids = root.userData.packStub ? ref.kids ?? [] : descendantUuids(root);
	const box = ref.box ?? (root.userData.packStub ? undefined : boxOf(root));
	hollow.userData = JSON.parse(JSON.stringify({ ...root.userData, packRef: { ...ref, kids, box }, packStub: true }));
	hollow.updateMatrix();
	return hollow.toJSON();
}

/**
 * 33 L1 — THE AUTOSAVE WRITES KIT PIECES AS STUBS TOO. 30c kept the autosave's GLTF FULL,
 * and that is what made Restore hang: Castle Courtyard's snapshot measured 51 MB (every
 * piece's geometry, its textures as PNG data URIs), right at the 50 MB cap — a bigger level
 * would silently get no crash recovery at all — and restoring it parsed all of that, then
 * serialized every child again for the wire. The export has no per-child filter (the
 * transient-objects ritual says the same), so a pristine piece is HOLLOWED for the export:
 * its children left out, `packStub` set and its kids recorded, exactly the shape
 * `stubElementOf` writes for a save. The restore refills it from the pack like any other
 * stub (the browser has the file cached from the session it came from); an unreachable
 * pack keeps the stub and says so, never dropping the piece.
 * fix-autosave-stamp-2: hollowed in an EXPORT VIEW (exportView.js), never on the live root.
 * It used to swap the live root's userData and detach its children until the exporter's
 * afterParse, after an async node walk: a userData write to the root in that window was
 * lost on the restore, and a refill had to be held off meanwhile.
 * @param {any} group the tree about to be exported
 * @returns {Map<any, {userData: any, children: any[]}>} the stub patches for `exportView`
 */
export function packStubPatches(group) {
	/** @type {Map<any, {userData: any, children: any[]}>} */
	const patches = new Map();
	if (!group) return patches;
	/** @type {any[]} */
	const roots = [];
	group.traverse((/** @type {any} */ node) => {
		if (node !== group && packRefOf(node) && !node.userData.packStub && node.children.length) roots.push(node);
	});
	for (const root of roots) {
		// a piece nested inside another piece is hollowed with its ancestor
		if ([...patches.keys()].some((p) => isAncestor(p, root))) continue;
		if (!isPristinePackRef(root)) continue;
		const userData = root.userData;
		const ref = /** @type {PackRef} */ (packRefOf(root));
		patches.set(root, { userData: { ...userData, packRef: { ...ref, kids: descendantUuids(root), box: ref.box ?? boxOf(root) }, packStub: true }, children: [] });
	}
	return patches;
}

/** @param {any} ancestor @param {any} node */
function isAncestor(ancestor, node) {
	for (let up = node.parent; up; up = up.parent) if (up === ancestor) return true;
	return false;
}

/** How many nodes a stub stands for (the root + what it refills to), for object budgets.
 * @param {any} node a serialized node (element.object) */
export function stubNodeCount(node) {
	const kids = node?.userData?.packStub ? node?.userData?.packRef?.kids : null;
	return Array.isArray(kids) ? kids.length : 0;
}

/** A child uuid every peer computes alike: the root's uuid with its last 12 hex digits
 * replaced by the child's index. @param {string} rootUuid @param {number} index */
function derivedUuid(rootUuid, index) {
	return String(rootUuid).slice(0, 24) + (index + 1).toString(16).padStart(12, '0');
}

/** A private copy of a parsed piece: geometry and material cloned (the edit tools mutate
 * both IN PLACE, and a copy must never move its siblings), textures shared.
 * @param {any} scene */
function instanceOf(scene) {
	const copy = scene.clone(true);
	/** @type {any[]} */
	const originals = [];
	scene.traverse((/** @type {any} */ node) => {
		if (node.isMesh) originals.push(node);
	});
	let i = 0;
	copy.traverse((/** @type {any} */ node) => {
		if (!node.isMesh) return;
		const original = originals[i++];
		node.geometry = node.geometry.clone();
		node.material = Array.isArray(node.material) ? node.material.map((/** @type {any} */ m) => m.clone()) : node.material.clone();
		// 33-scenes: remember what this copy was cloned FROM, so kitInstancing can draw every
		// pristine copy of one piece as ONE instanced call with the template's own geometry
		// and material (clone() keeps the traverse order, so the i-th mesh is its original)
		if (original && !Array.isArray(original.material))
			kitSources.set(node, {
				geometry: node.geometry,
				version: node.geometry.attributes?.position?.version ?? 0,
				material: node.material,
				template: original,
				sig: ''
			});
	});
	return copy;
}

/** 33-scenes: copy mesh -> {geometry, version, material} it had when it was cloned, and the
 * TEMPLATE mesh it was cloned from (kitInstancing.js). A WeakMap: a removed piece frees it.
 * @type {WeakMap<any, {geometry: any, version: number, material: any, template: any, sig: string}>} */
const kitSources = new WeakMap();

/** The kit source record of a placed pack-piece mesh, or null (kitInstancing.js) @param {any} mesh */
export function kitMeshSource(mesh) {
	return kitSources.get(mesh) ?? null;
}

/**
 * The synchronous half of a refill: clone the parsed piece and hang its children under the
 * stub. Returns false when the stub was replaced (a clear, a reload of the same file) or
 * filled while the template was on its way.
 * @param {any} root @param {PackRef} ref @param {string} hash @param {any} scene
 */
function attachCopy(root, ref, hash, scene) {
	if (!root.userData.packStub || root.children.length) return false;
	// still in the scene? (an ancestor walk, not a tree search per piece)
	const group = get(objectsGroup);
	let up = root.parent;
	while (up && up !== group) up = up.parent;
	if (!group || up !== group) return false;
	const copy = instanceOf(scene);
	/** @type {any[]} */
	const nodes = [];
	copy.traverse((/** @type {any} */ node) => {
		if (node !== copy) nodes.push(node);
	});
	const kids = Array.isArray(ref.kids) ? ref.kids : [];
	// a stub that lost its kids (a merge import re-uuids the tree) still has to give
	// every peer the SAME child uuids: derive them from the root's
	nodes.forEach((node, i) => {
		node.uuid = typeof kids[i] === 'string' && kids[i] ? kids[i] : derivedUuid(root.uuid, i);
	});
	const hideShadow = root.userData.shadow === false;
	for (const child of [...copy.children]) root.add(child);
	if (hideShadow)
		root.traverse((/** @type {any} */ node) => {
			if (!node.isMesh) return;
			node.castShadow = false;
			node.receiveShadow = false;
			node.userData.shadow = false;
		});
	delete root.userData.packStub;
	if (Object.prototype.hasOwnProperty.call(root, 'raycast')) delete root.raycast; // 36 U9: the real meshes pick now
	root.userData.packRef = { ...ref, hash, kids: nodes.map((node) => node.uuid), box: ref.box ?? boxOf(root) };
	pokeSoon();
	return true;
}

/** @type {any} */
let pokeTimer = null;
/** 33 L1: refills poke the scene at most ~5 times a second — a castle refills 180 pieces,
 * and every poke re-runs every objectsGroup subscriber (the object list re-renders whole).
 * A timer, so the last refill of a burst is always announced. */
function pokeSoon() {
	if (pokeTimer) return;
	pokeTimer = setTimeout(() => {
		pokeTimer = null;
		pokeScene();
	}, 200);
}

/**
 * Refill a stub from its pack. Resolves true when it filled, false when it could not (or
 * is no longer in the scene, or was filled meanwhile). The children take the recorded
 * uuids, so every peer converges on the same ones.
 * @param {any} root @returns {Promise<boolean>}
 */
export function fillPackRef(root) {
	if (!root?.userData?.packStub) return Promise.resolve(false);
	const ref = packRefOf(root);
	if (!ref) return Promise.resolve(false);
	const inflight = filling.get(root.uuid);
	if (inflight) return inflight;
	const url = packRefUrl(ref);
	packRefsPending.update((n) => n + 1);
	fillsByUrl.set(url, (fillsByUrl.get(url) ?? 0) + 1);
	const job = (async () => {
		try {
			const { hash, scene } = await loadPackTemplate(url);
			// 33 L1: every copy of one piece waits on the SAME template promise, so without
			// this all of them clone and attach inside the one task that resolved it (a
			// castle's walls were one 500 ms block). The scheduler runs them a slice at a time.
			return await schedule(() => attachCopy(root, ref, hash, scene));
		} catch (error) {
			// 36 U9: the piece stays a (red) placeholder with the reason on it, and the scene's
			// "N objects failed — Retry all" toast replaces the old one-toast-per-file
			if (!reported.has(url)) {
				reported.add(url);
				console.log('kit piece could not be loaded: ' + url, error);
			}
			return false;
		} finally {
			filling.delete(root.uuid);
			const left = (fillsByUrl.get(url) ?? 1) - 1;
			if (left > 0) fillsByUrl.set(url, left);
			else fillsByUrl.delete(url);
			packRefsPending.update((n) => n - 1);
		}
	})();
	filling.set(root.uuid, job);
	return job;
}

/** Resolves once no refill is in flight (the author script and the suites wait on it). */
export function packRefsSettled() {
	return new Promise((resolve) => {
		/** @type {any} */
		let off = null;
		off = packRefsPending.subscribe((n) => {
			if (n > 0) return;
			queueMicrotask(() => off?.());
			resolve(true);
		});
	});
}

/** Refill every stub in the scene, and learn the pristine fingerprint of every piece whose
 * file we have not parsed yet (a scene restored from the autosave), so a later save can
 * write it as a stub again. */
function scan() {
	const group = get(objectsGroup);
	if (!group) return;
	/** @type {{stub: any, url: string, box: number[]}[]} */
	const hollow = [];
	group.traverse((/** @type {any} */ node) => {
		const ref = packRefOf(node);
		if (!ref) return;
		if (node.userData.packStub) {
			if (!node.children.length) {
				fillPackRef(node);
				// 36 U9: a stub with no box (a file saved before 1.19) gets a 1 m block, so
				// it can be seen, selected and recovered like every other
				hollow.push({ stub: node, url: packRefUrl(ref), box: placeholderBoxOf(node) });
				node.raycast = stubRaycast;
			}
		} else if (ref.hash && !fingerprints.has(ref.hash)) {
			loadPackTemplate(packRefUrl(ref)).catch(() => {});
		}
	});
	stubList = hollow;
	drawPlaceholderBoxes(hollow);
}

// ---- placeholders (33 L1, 36 U9) ----------------------------------------------------------
//
// A block where each kit piece will be, while its pack file is on its way: a load shows the
// level's SHAPE at once and the real pieces replace the blocks as they arrive. The drawing is
// placeholders.js (two instanced calls, the boxes or the hologram style); THIS side makes the
// STUB itself pickable — an empty Group has nothing for a raycast to hit — so a placeholder
// is selected, moved, multi-selected and right-clicked through the ordinary object paths,
// and the piece lands where the stub is when it arrives (its children hang under the stub).

/** the stubs drawn by the last scan @type {{stub: any, url: string, box: number[]}[]} */
let stubList = [];

const _inv = new THREE.Matrix4();
const _ray = new THREE.Ray();
const _hitBox = new THREE.Box3();
const _hit = new THREE.Vector3();

/**
 * A stub's raycast: its placeholder box, with a face normal so a drop or a snap can rest on
 * it. Installed per instance by `scan` and removed when the piece arrives (attachCopy).
 * @this {any} @param {any} raycaster @param {any[]} intersects
 */
function stubRaycast(raycaster, intersects) {
	if (!this.userData?.packStub || this.children.length) return;
	const box = placeholderBoxOf(this);
	_inv.copy(this.matrixWorld).invert();
	_ray.copy(raycaster.ray).applyMatrix4(_inv);
	_hitBox.min.set(box[0], box[1], box[2]);
	_hitBox.max.set(box[3], box[4], box[5]);
	if (!_ray.intersectBox(_hitBox, _hit)) return;
	// the face the ray entered: the axis where the hit sits on the box's boundary
	const normal = new THREE.Vector3();
	let best = Infinity;
	for (let axis = 0; axis < 3; axis++) {
		const v = _hit.getComponent(axis);
		const toMin = Math.abs(v - _hitBox.min.getComponent(axis));
		const toMax = Math.abs(v - _hitBox.max.getComponent(axis));
		if (toMin < best) {
			best = toMin;
			normal.set(0, 0, 0).setComponent(axis, -1);
		}
		if (toMax < best) {
			best = toMax;
			normal.set(0, 0, 0).setComponent(axis, 1);
		}
	}
	const point = _hit.clone().applyMatrix4(this.matrixWorld);
	const distance = raycaster.ray.origin.distanceTo(point);
	if (distance < raycaster.near || distance > raycaster.far) return;
	intersects.push({ distance, point, object: this, face: { a: 0, b: 0, c: 0, normal, materialIndex: 0 }, faceIndex: 0, placeholder: true });
}

/** How many placeholder blocks are drawn (the suites read it). */
export function placeholderCount() {
	return stubList.length;
}

/** @param {any} object @returns {boolean} a kit piece still waiting for its file */
export function isLoadingStub(object) {
	return !!(object?.userData?.packStub && packRefOf(object) && !object.children?.length);
}

/**
 * What a placeholder's piece is doing, for the Inspector, the context menu and the tooltip.
 * @param {any} object
 * `filling` = its refill is at work (a verdict will come)
 * @returns {null | {url: string, item: string, pack: string, load: import('./loadStates').FileLoad | null, filling: boolean}}
 */
export function stubLoadInfo(object) {
	if (!isLoadingStub(object)) return null;
	const ref = /** @type {PackRef} */ (packRefOf(object));
	const url = packRefUrl(ref);
	return { url, item: ref.item, pack: ref.pack, load: loadOf(url), filling: filling.has(object.uuid) };
}

/**
 * Retry a placeholder's FILE now — every copy of the piece comes back together (one template
 * per url). A file that gave up is fetched afresh; one waiting out its backoff stops waiting;
 * one stalled mid-stream is abandoned and started over.
 * @param {string} url
 */
export function retryFile(url) {
	reported.delete(url);
	const control = controls.get(url);
	if (control && templates.has(url)) {
		// mid-parse there is nothing to cut short: the file is already here
		if (!control.wake && !control.abort) return true;
		control.manual = true;
		if (control.wake) control.wake();
		else control.abort?.(new DOMException('retry', 'AbortError'));
		return true;
	}
	let any = false;
	for (const { stub, url: u } of stubList) {
		if (u !== url) continue;
		fillPackRef(stub);
		any = true;
	}
	return any;
}

/** Retry the file behind one stub (the context menu, a double-click on a red box). @param {any} object */
export function retryPlaceholder(object) {
	const info = stubLoadInfo(object);
	return info ? retryFile(info.url) : false;
}

/** A double-click on a RED placeholder retries it; anything else is not ours. @param {any} object */
export function retryIfFailed(object) {
	const info = stubLoadInfo(object);
	if (info?.load?.phase !== 'failed') return false;
	retryFile(info.url);
	return true;
}

/** Retry every file that gave up. @returns {number} how many files were retried */
export function retryAllPlaceholders() {
	const urls = new Set();
	for (const { url } of stubList) if (loadOf(url)?.phase === 'failed') urls.add(url);
	for (const url of urls) retryFile(url);
	return urls.size;
}
setRetryAllHook(() => retryAllPlaceholders());

/** the stub OBJECTS drawn now (the hover tooltip raycasts them) */
export function placeholderStubObjects() {
	return stubList.map((entry) => entry.stub);
}

/** the drawn stubs, for the suites: [{uuid, url, state}] */
export function placeholderStubs() {
	return stubList.map(({ stub, url }) => ({ uuid: stub.uuid, url, phase: loadOf(url)?.phase ?? 'loading' }));
}

let started = false;
/** @type {any} */
let scanTimer = null;

/** Watch the scene for stubs (a loaded file, a peer's broadcast, a late joiner's sync). */
export function startPackRefs() {
	if (started || typeof window === 'undefined') return;
	started = true;
	// 30b integrate: undo keeps a pristine piece as its stub (history.registerReferenceSnapshot).
	// Dynamic: history's import subtree must not gain an edge to the Explorer through here.
	import('./history').then((history) =>
		history.registerReferenceSnapshot((/** @type {any} */ object) => (isPristinePackRef(object) ? stubElementOf(object) : null))
	);
	objectsGroup.subscribe(() => {
		if (scanTimer) return;
		scanTimer = setTimeout(() => {
			scanTimer = null;
			scan();
		}, 30);
	});
}
