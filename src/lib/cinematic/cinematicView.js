// 100 C1 — THE CINEMATIC VIEW SWITCH (a LAZY chunk: three/webgpu, three/tsl and the lighting arrive with
// the first press; phones, Quest and XR sessions never load it — cinematicState.js does not offer it there).
//
// One renderer in GPU memory at a time, the SAME live scene, nothing rebuilt:
//   on:  the sky / environment unrolled to CPU copies (envHandover) → the WebGL context RELEASED
//        (render/view.js: lost on purpose, Scene.svelte does not report it) → a fresh canvas over the
//        WebGL one (a canvas keeps one context type for life; pointer input still lands on the WebGL
//        canvas underneath, so picking, gizmos and orbit are untouched) → WebGPURenderer → stand-ins for
//        the GLSL materials it cannot run → troika text as canvas-texture quads (labelQuads) → the lighting pipeline → compiled off the frame (the seam's
//        compileAsync, which closes the scene bracket three's WebGPU compile leaves open: L1a) → threlte's
//        render task hands its frame to `draw` (render/view.js). Everything else keeps ticking: flows,
//        physics, gizmos, undo, peers, autosave, the recorder's stages.
//   off: the WebGPU renderer, its pipeline and canvas disposed → stand-ins back → the WebGL context
//        restored (three rebuilds from JS memory; Scene.svelte marks every material for recompile) → the
//        environment's render targets refilled in place from the copies (W19) → held geometry disposals run.
// A failure on the way in or while on (a pipeline that does not compile on this graphics path — D3D11 /
// FXC fails both GI passes — or a lost device) falls back to the standard view by itself, with one toast,
// and the switch is disabled for the rest of the session with the reason.
import * as THREE from 'three';
import { get } from 'svelte/store';
import { fine, setViewOwner, flushHeldDisposals, viewSelection, mainContextReleased, mainContext } from '../render/view.js';
import { loading } from '../sceneLoader';
import { releaseMainContext, rememberArrays, restoreMainContext, stopCompile, askOnce, contextIdle, startWaits, wakeGraphics, WAKE_PROGRAMS_MS } from './mainContext.js';
import { keepTrue, lightsInOneOrder } from './keepTrue.js';
import { glGenerationEnding, glGenerationStarting, gpuGenerationStarting, gpuGenerationEnded, generationStats } from '../render/generations.js';
import { compileAsync, compilesEnd } from '../render/compile.js';
import { keepSwitchedShadows } from './shadowKeep.js';
import { holdShadowUpdates, renderHeldShadows } from '../render/shadowUpdates.js';
import { captureEnvironment, useCopies, restoreEnvironment } from './envHandover.js';
import { buildPipeline, bakedMrt, groundMrt } from './pipeline.js';
import { createHairLines } from './hairLines.js';
import { strandNodes } from './hairCover.js';
import { drawnPicture } from '../render/readCanvas.js';
import { mainViewFailed } from '../render/startAgain.js';
import { keepLastPicture, dropLastPicture, lastPicture } from './lastPicture.js';
import { createGridTwin } from './gridTwin.js';
import { classifyMaterial, standInLook, fluidLevel, SEE_THROUGH, notShownText, effectiveQuality, createDropWatch, isOpening, OPENING_MS, quantile, lightingPlan, planKey, stepText, createCostMeter, costKey, LIGHT_SWITCHES, badCanvasError, FIRST_PICTURE_MS, NO_PICTURE, BAD_PICTURES, firstWait, rebuildWait, pictureWatch } from './cinematicCore.js';
import { HEIGHT_FOG } from '../fogModes.js';
import { volumetricFogOn, lookForView, lookKey } from './ownLook.js';
import { lookCameraUuid } from '../filmLook';
import { filming } from '../filmClock.js';
import { arraysChanged, hairComing, tickArraysLazy } from '../arrayTick.js';
import { objectsGroup } from '../../stores/sceneStore';

/** 102b-papercuts: what the chip names: the stand-ins, plus a height fog (WebGL-only shader chunk) and the Look's volumetric fog @param {any} swap */
const shownKinds = (swap) => [...swap.kinds, ...(HEIGHT_FOG[2] > 0.5 ? ['heightfog'] : []), ...(volumetricFogOn() ? ['volumetricfog'] : [])];
// the STORE leaf, never ./cinematicState.js (that one reaches the app's stores: this chunk's preload list)
import { cinematicState, cinematicPrefs, cinematicCosts, disableCinematic, cinematicDisabled } from './cinematicStore.js';
import { deformersOf } from '../vertexDeform.js';
import { createLabelQuads } from './labelQuads.js';
import { createFxCover } from './fxCover.js';
import { createReliefCover } from './reliefCover.js';
import { createWetCover } from './wetCover.js';
import { createWaterCover } from './waterCover.js';
import { registerParkHook } from '../parkHooks.js'; // fix-autosave-stamp-2

/** @typedef {{ gl: any, scene: any, camera: () => any, toast: (msg: string) => void, water?: (camera: any, out?: any[]) => any, noWater?: boolean, noHairLines?: boolean, cover?: boolean }} ViewCtx */
/** @type {ViewCtx | null} what the app handed over (cinematicState.js) */
let app = null;

/** the stand-in colours by kind (a plain material in roughly the thing's colour) */
const STAND_IN_COLOR = { water: 0x2f6f8f, fluid: 0x3a7fa8, particles: 0xd8dde6, custom: 0x8a8f98 };

/** @type {any} */
let live = null;
/** @type {Promise<any> | null} */
let busy = null;
const log = { switches: /** @type {any[]} */ ([]), errors: /** @type {any[]} */ ([]), frames: /** @type {number[]} */ ([]), hands: /** @type {any[]} */ ([]) };

const now = () => performance.now();
const nextFrame = () => new Promise((r) => requestAnimationFrame(() => r(undefined)));
/** @param {Record<string, any>} patch */
const patchState = (patch) => cinematicState.update((s) => ({ ...s, ...patch }));

/** @param {any} r the WebGPU renderer @param {HTMLCanvasElement} glCanvas */
function drawnPixels(r, glCanvas) {
	const b = glCanvas.getBoundingClientRect();
	return Math.round(b.width * r.getPixelRatio()) * Math.round(b.height * r.getPixelRatio());
}

/**
 * ONE bone-matrix layout for both renderers. The WebGL view pads `skeleton.boneMatrices` to its bone texture the
 * first time it draws a skeleton (computeBoneTexture). The WebGPU view keeps last frame's bone matrices for TRAA in a
 * MODULE-LEVEL cache keyed by skeleton (three's `_previousBoneMatricesData`), sized from the array it saw first. A
 * skeleton the WebGPU view met unpadded (a peer's avatar arriving while the view is on) was later padded by WebGL,
 * and the next entry threw "offset is out of bounds" copying the longer array into the cached one: the view turned
 * itself off for the session. Padding every skeleton before the WebGPU view can meet it removes the mismatch: the
 * ones already there on entry (scan) and every one made from then on (Skeleton.init). The texture is the one the
 * WebGL view would make on its first draw anyway; WebGPU reads the first `bones.length` matrices of the array.
 * @param {any} sk
 */
function padSkeleton(sk) {
	if (sk && sk.boneTexture === null && sk.bones?.length) sk.computeBoneTexture();
}
let skeletonsPadded = false;
function padNewSkeletons() {
	if (skeletonsPadded) return;
	skeletonsPadded = true;
	const init = THREE.Skeleton.prototype.init;
	THREE.Skeleton.prototype.init = function () {
		init.call(this);
		padSkeleton(this);
	};
}

/**
 * Stand-ins for what the WebGPU renderer cannot draw, and the editor grid's twin (W2: its ShaderMaterial's
 * fallback is OPAQUE and wrote depth over the whole view). `scan()` runs on the way in and then about once
 * a second, so objects added while the view is on (a load, a peer's edit, a new emitter) get theirs too.
 * @param {any} W @param {any} scene @param {{ covered: (o: any, m: any) => boolean, guests?: Set<any>, layer?: number, sceneDepth?: any, jitter?: any, hairOver?: any, waterDepth?: any, waterOn?: any } | null} [fx] what the view draws itself (C2-2 / C2-4)
 * @param {any} [T] three/tsl
 */
export function createSwapper(W, scene, fx = null, T = null) { // exported for tests (fix-autosave-stamp-2)
	/** @type {{ o: any, i: number, m: any, stand: any, kind?: any }[]} */
	const swapped = [];
	/** @type {{ g: any, twin: any }[]} */
	const grids = [];
	/** @type {Set<any>} */
	const stands = new Set();
	/** the boxes of fluid tanks, kept at the height of their fluid @type {Set<any>} */
	const tanks = new Set();
	/** see-through materials with a shader graph in them, drawn as their plain base: faint @type {Set<any>} */
	const faint = new Set();
	const isOwn = (/** @type {any} */ o) => {
		const content = get(objectsGroup);
		for (let p = o; p; p = p.parent) if (p === content) return !o.userData?.localOnly;
		return false;
	};
	/** every frame: a tank fills, drains and is refilled while the view is on */
	function tick() {
		followGrids();
		for (const o of tanks) {
			const v = o.userData.visual;
			const h = fluidLevel(v.positions, v.geometry.drawRange.count, v.size[1]);
			const stand = o.material;
			if (stands.has(stand)) stand.visible = h > 0;
			o.scale.y = Math.max(h / v.size[1], 1e-3);
			o.position.y = (h - v.size[1]) / 2;
		}
	}
	/** @type {Set<any>} */
	let kinds = new Set();
	/** @param {any} o @param {number} i @param {any} from @param {any} to */
	const put = (o, i, from, to) => {
		if (Array.isArray(o.material)) {
			if (o.material[i] === from) o.material[i] = to;
		} else if (o.material === from) o.material = to;
	};
	// fix-autosave-stamp-2: the stand-ins never reach a save. They sit on the scene's own objects for
	// the whole view, so a session save, a joiner's full sync or an autosave taken during it wrote the
	// stand-in material as the object's own. A park hook (golden rule 10's ritual) puts
	// each object's real material back while a serialiser reads the scene.
	const unregisterPark = registerParkHook(() => {
		if (!swapped.length) return null;
		const held = [...swapped];
		for (const { o, i, m, stand } of held) put(o, i, stand, m);
		return () => {
			for (const rec of held) if (swapped.includes(rec)) put(rec.o, rec.i, rec.m, rec.stand);
		};
	});
	const deformed = (/** @type {any} */ o) => !!o?.isMesh && deformersOf(o).length > 0;

	/** @param {any} g the editor grid (threlte's Grid: a plane with a ShaderMaterial) */
	function gridTwin(g) {
		const twin = createGridTwin(W, T, g, fx?.guests ? /** @type {any} */ (fx) : undefined);
		fx?.guests?.add(twin);
		g.parent?.add(twin);
		g.visible = false;
		grids.push({ g, twin });
		followGrids();
	}
	/** the twin stands where the real one does (it follows the view), and goes with it: Play and "Show grid" off take the real one away */
	function followGrids() {
		for (const rec of [...grids]) {
			const { g, twin } = rec;
			if (g.parent) {
				twin.position.copy(g.position);
				twin.renderOrder = g.renderOrder;
				twin.geometry = g.geometry;
				continue;
			}
			fx?.guests?.delete(twin);
			twin.removeFromParent();
			twin.material.dispose();
			grids.splice(grids.indexOf(rec), 1);
		}
	}

	function scan() {
		/** @type {Set<any>} */
		const now = new Set();
		scene.traverse((/** @type {any} */ o) => {
			if (o.isSkinnedMesh) padSkeleton(o.skeleton);
			if (o.name === 'editor-grid') {
				if (T && o.visible && !grids.some((x) => x.g === o)) gridTwin(o);
				return;
			}
			// 102: Spark's splat meshes are never swapped (a stand-in material on its quads draws garbage, and
			// its GLSL is a fatal compile here) — splatRuntime hides them for the view; the chip names them
			if (o.userData?.splatVisual) {
				o.visible = false;
				return;
			}
			if (o.userData?.splat && o.visible !== false) now.add('splats');
			const list = Array.isArray(o.material) ? o.material : o.material ? [o.material] : [];
			list.forEach((/** @type {any} */ m, /** @type {number} */ i) => {
				if (stands.has(m)) {
					const rec = swapped.find((x) => x.stand === m);
					if (rec?.kind && o.visible !== false) now.add(rec.kind);
					return;
				}
				const c = classifyMaterial(o, m, { deformed, covered: fx?.covered });
				if (c.kind && o.visible !== false && !o.userData?.localOnly) now.add(c.kind);
				if (!c.swap) {
					// a graph that decides the alpha (Turtle tracks: nearly all of the sheet is empty) leaves its white base here: a solid sheet
					if (T && c.kind === 'shader' && m.transparent && !m.opacityNode) {
						m.opacityNode = T.float(SEE_THROUGH * (m.opacity ?? 1));
						m.needsUpdate = true;
						faint.add(m);
					}
					return;
				}
				const tint = m.uniforms?.color?.value ?? m.uniforms?.uColor?.value ?? m.uniforms?.diffuse?.value;
				const color = tint?.isColor ? tint : new THREE.Color(/** @type {any} */ (STAND_IN_COLOR)[c.kind ?? 'custom'] ?? STAND_IN_COLOR.custom);
				const water = c.kind === 'water' || c.kind === 'fluid';
				const look = standInLook(o, m, c.kind, isOwn(o));
				const clear = look.opacity < 1;
				// a tank's own box shows its inside; the fluid in it is seen from outside, with its top
				const stand = new W.MeshStandardNodeMaterial({ color, roughness: water ? 0.15 : 0.7, metalness: 0, transparent: clear, opacity: look.opacity, side: look.fill ? THREE.FrontSide : m.side, depthWrite: m.depthWrite !== false && !clear });
				stand.visible = look.draw;
				if (look.fill) tanks.add(o);
				stand.name = 'cinematic-stand-in';
				stands.add(stand);
				swapped.push({ o, i, m, stand, kind: c.kind });
				if (Array.isArray(o.material)) o.material[i] = stand;
				else o.material = stand;
			});
		});
		kinds = now;
		tick();
		return kinds;
	}

	return {
		scan,
		tick,
		get kinds() {
			return kinds;
		},
		get swapped() {
			return swapped.length;
		},
		undo() {
			unregisterPark();
			for (const { o, i, m, stand } of swapped) {
				put(o, i, stand, m);
				stand.dispose();
			}
			swapped.length = 0;
			stands.clear();
			for (const o of tanks) {
				o.scale.y = 1;
				o.position.y = 0;
			}
			tanks.clear();
			for (const m of faint) {
				delete m.opacityNode;
				m.needsUpdate = true;
			}
			faint.clear();
			for (const { g, twin } of grids) {
				g.visible = true;
				fx?.guests?.delete(twin);
				twin.removeFromParent();
				twin.material.dispose(); // the geometry is the real grid's
			}
			grids.length = 0;
		}
	};
}

/** a GPU error that means "this graphics path cannot draw the view" (compile / pipeline creation) @param {string} msg */
function fatalGpuError(msg) {
	return /compile|E_FAIL|createRenderPipeline|RenderPipeline|ShaderModule|WGSL|Invalid (Shader|RenderPipeline)/i.test(msg);
}

/** a WebGPU error that means the instance or the device went away under the view @param {string} msg */
function lostGpuError(msg) {
	return /Instance dropped|external Instance reference|instance (was |is )?(lost|dropped|destroyed)|device (was |is )?(lost|destroyed)/i.test(msg);
}

const LOST = 'the graphics device was lost.';
const NO_COMPILE = 'its lighting does not compile on this graphics path.';
const BAD_CANVAS = 'its canvas cannot be drawn to on this graphics path.';
const SLOW = 'the graphics card did not answer in time.';
/** the longest a start waits WITHOUT any answer of the card (its own start, one of its programs) */
const START_MS = 30000;
let startMs = START_MS;
/** the waits of the start that is running: switching off ends them @type {ReturnType<typeof startWaits> | null} */
let starting = null;
/** the WebGL context was given back once: the next start follows an off */
let wasOff = false;
/** what keeps a Mac's graphics process answering in the start that is running @type {ReturnType<typeof wakeGraphics> | null} */
let awake = null;
/** the card handed something back: the start's limits begin again */
const heard = () => (starting?.answered(), awake?.answered());

/** the reason fail() shows for a thrown / rejected `e` @param {any} e @param {string} otherwise */
function reasonOf(e, otherwise) {
	return lostGpuError(String(e?.message ?? e)) ? LOST : otherwise;
}

/**
 * fix-batch-4 G30: three r186 pops its WebGPU error scopes with no catch (WebGPUPipelineUtils: a bare
 * `.then`, and an async Promise executor), so once the browser drops the instance every pipeline it makes
 * rejects UNHANDLED ("Instance dropped in popErrorScope", ~60 per start) and the page said "Something went
 * wrong" instead of the view's own note. The device's promise-returning calls are guarded here: a rejection
 * is logged and turns the view off with its reason, once; three reads a null scope (nothing to report).
 * @param {any} device @param {any} g the live view this device belongs to
 */
function guardDevice(device, g) {
	if (!device || device.__tpGuarded) return;
	device.__tpGuarded = true;
	/** @param {any} e */
	const rejected = (e) => {
		const msg = String(e?.message ?? e).slice(0, 300);
		if (log.errors.length < 200) log.errors.push({ at: Math.round(now()), rejected: msg });
		if (live === g && !g.failing) void fail(reasonOf(e, NO_COMPILE));
	};
	const pop = typeof device.popErrorScope === 'function' ? device.popErrorScope.bind(device) : null;
	if (pop)
		device.popErrorScope = () =>
			pop().catch((/** @type {any} */ e) => {
				rejected(e);
				return null;
			});
	const q = device.queue;
	const done = typeof q?.onSubmittedWorkDone === 'function' ? q.onSubmittedWorkDone.bind(q) : null;
	if (done) q.onSubmittedWorkDone = () => done().catch((/** @type {any} */ e) => rejected(e));
}

/** a program made beside the drawing came out wrong: from then on nothing is prepared, the first picture makes them as it always did */
let plain = false;
/** e2e: the next program that is prepared is a wrong one */
let breakNext = false;
/** e2e: the next start's programs are asked for and never answered (a graphics process that is stuck), or one every so many ms; 0 = as they come */
let muteNextStart = 0;

/** Between two pictures three makes a program ready for 8 ms at a time, then the next picture is drawn: for one of hair that was 2 seconds of waiting for pictures, for
 * each head, and all of them came at the end. A program of hair is made ready in one piece; the card compiles it beside the drawing as before. @param {any} r */
function hairInOnePiece(r) {
	const nodes = r._nodes;
	const build = nodes?.getForRenderAsync;
	if (!build) return;
	const on = async () => {};
	nodes.getForRenderAsync = (/** @type {any} */ o, /** @type {any} */ rest) => build.call(nodes, o, o.object?.strandUniforms || o.object?.parent?.strandUniforms ? on : rest);
}

/** how many programs that nothing uses any more stay on the card */
const KEEP = 16;
/** three throws a program away with the last thing that used it: back to a haircut the scene had a moment ago cost as much as a new one. The last ones stay a while. @param {any} r */
function keepPrograms(r) {
	const all = r._pipelines;
	if (!all?._releasePipeline || !all._releaseProgram) return;
	const [pipeline, program] = [all._releasePipeline.bind(all), all._releaseProgram.bind(all)];
	/** @type {any[]} the oldest first */
	const kept = [];
	const free = (/** @type {any} */ x) => x && x.usedTimes === 0 && !kept.some((p) => p.vertexProgram === x || p.fragmentProgram === x);
	all._releaseProgram = (/** @type {any} */ x) => void (free(x) && program(x));
	all._releasePipeline = (/** @type {any} */ p) => {
		if (!p.vertexProgram) return pipeline(p); // a compute one
		if (kept.includes(p)) kept.splice(kept.indexOf(p), 1);
		kept.push(p);
		while (kept.length > KEEP) {
			const old = kept.shift();
			if (old.usedTimes > 0) continue; // in use again
			pipeline(old);
			for (const x of new Set([old.vertexProgram, old.fragmentProgram])) if (free(x)) program(x);
		}
	};
}

/** What is prepared wrong must not keep the view off: thrown away with its renderer, and the view starts again without preparing. @param {any} device @param {any} g */
function watchPreparing(device, g) {
	if (!device?.createRenderPipelineAsync) return;
	const make = device.createRenderPipelineAsync.bind(device);
	const mute = muteNextStart;
	muteNextStart = 0;
	/** the slow card's queue: one answer every `mute` ms @type {Promise<any>} */
	let queue = Promise.resolve();
	const wrong = (/** @type {any} */ e) => {
		if (plain || live !== g || g.failing) return;
		// a shader the card refuses is refused in a picture too: that switches the view off, at once
		if (/ShaderModule|shader module|WGSL|entry point/i.test(String(e?.message ?? e))) return;
		plain = g.redo = true;
		log.errors.push({ at: Math.round(now()), prepared: String(e?.message ?? e).slice(0, 300) });
		g.wake?.(); // a start that waits for its first picture: none comes from what is thrown away
		if (g.shown) startAgain();
	};
	device.createRenderPipelineAsync = (/** @type {any} */ d) => {
		const ours = String(d?.label ?? '').startsWith('renderPipeline_'); // three's; the hair lines look after their own
		if (ours && mute) {
			if (mute === Infinity) return new Promise(() => {});
			// asked for at once (three clears its descriptor after the call); only the answer is held back
			const real = make(d);
			real.catch(() => {});
			const made = (queue = queue.then(() => new Promise((resolve) => setTimeout(resolve, mute)))).then(() => real);
			void made.then(() => live === g && heard(), wrong);
			return made;
		}
		if (ours && breakNext) {
			breakNext = false;
			d = { ...d, fragment: { ...d.fragment, targets: [{ format: 'no-such-format' }] } };
		}
		try {
			const made = make(d);
			// each program the card hands back: the start's time without an answer begins again
			if (ours) made.then(() => live === g && heard(), wrong);
			return made;
		} catch (e) {
			if (ours) wrong(e);
			throw e;
		}
	};
}

function startAgain() {
	if (busy || !wanted) return;
	void inTurn(() => teardown('prepared wrong').then(() => (wanted ? enter() : null)));
}

/** a new sky picture is made on the WebGL context this view let go: off once, the sky is made, on again */
mainContext.ask = askOnce(
	async () => {
		while (busy) await busy; // it may be the start that let the context go just now
		if (!live || !wanted) return false;
		if (mainContext.waits) await inTurn(() => teardown('a new sky').then(() => contextIdle()).then(() => (wanted ? enter() : null)));
		return true;
	},
	(e) => log.errors.push({ at: Math.round(now()), msg: 'a new sky: ' + String(e?.message ?? e).slice(0, 300) })
);

/** the last wish: on or off. A start that is not wanted any more takes itself away */
let wanted = false;
/** One switch at a time, in the order they were asked. The sign that one is running is taken away by the last one only: the first to end took it away for all, and the next start ran
 * into the leaving before it, with two canvases left in the page. @param {() => any} step @returns {Promise<any>} */
function inTurn(step) {
	const p = busy ? busy.then(step) : Promise.resolve(step());
	const mine = p.then(
		() => {},
		() => {}
	).then(() => {
		if (busy === mine) busy = null;
	});
	busy = mine;
	return p;
}

/** e2e (G30): the next start's device behaves like one whose instance the browser dropped mid-start */
let dropOnNextStart = false;

/** @param {any} device */
function dropInstance(device) {
	const drop = (/** @type {string} */ m) => () => Promise.reject(Object.assign(new Error(m), { name: 'OperationError' }));
	device.popErrorScope = drop('Instance dropped in popErrorScope');
	if (device.queue) device.queue.onSubmittedWorkDone = drop('A valid external Instance reference no longer exists.');
}

/** @param {string} reason a short plain sentence */
async function fail(reason) {
	if (live?.failing || (live?.redo && reason !== LOST && reason !== SLOW)) return; // it starts again anyway
	// G30: already off for a failure (a late rejection after the teardown, a second catch): said once
	if (!live && cinematicDisabled.reason) return;
	if (live) live.failing = true;
	log.errors.push({ at: Math.round(now()), fatal: reason });
	disableCinematic(reason);
	app?.toast('Cinematic view is off: ' + reason + ' Back to the standard view.');
	// directly, not queued behind a switch in progress (that switch is what failed)
	await teardown('failed');
}

/**
 * turn the view on (resolves with the timing record, or null when it could not)
 * @param {ViewCtx} ctx @returns {Promise<any>}
 */
export function enterCinematic(ctx) {
	app = ctx;
	// a second ask (the boot's own, a press) that waited for a start that failed: off is off for the session, and that
	// start is still giving the standard view back
	if (cinematicDisabled.reason) return Promise.resolve(null);
	// never over the card "This page did not load", nor while the main view starts again: there is nothing to show
	if (mainViewFailed()) return Promise.resolve(null);
	wanted = true;
	if (live && !busy) return Promise.resolve(true);
	return inTurn(() => (cinematicDisabled.reason || !wanted ? null : live ? true : enter()));
}

async function enter() {
	try {
		return await enterSteps();
	} catch (e) {
		// G30: anything the start throws (a dropped instance mid-start, most of all) is the fallback, never an
		// unhandled rejection under the switch's press
		log.errors.push({ at: Math.round(now()), msg: String(/** @type {any} */ (e)?.message ?? e).slice(0, 300), stack: String(/** @type {any} */ (e)?.stack ?? '').split('\n').slice(1, 7).join(' | ').slice(0, 900) });
		await fail(reasonOf(e, NO_COMPILE));
		return null;
	} finally {
		awake?.end();
		awake = null;
		starting = null;
		dropLastPicture(); // the first picture is there, or none comes
	}
}

/** @returns {Promise<any>} */
async function enterSteps() {
	const gl = app?.gl;
	const scene = app?.scene;
	const cam = app?.camera();
	if (!gl || !scene || !cam) return null;
	if (gl.xr?.isPresenting) return null;
	const t = { start: now(), imported: 0, released: 0, init: 0, compiled: 0, firstFrame: 0 };
	patchState({ mode: 'entering', error: '', dropped: 0, off: [], stepped: '' });
	// a card that does not answer: the start gives up after START_MS, and at once when the view is switched off
	const waits = (starting = startWaits(startMs));
	let W;
	let T;
	try {
		[W, T] = await Promise.all([import('three/webgpu'), import('three/tsl')]);
	} catch (e) {
		patchState({ mode: 'off', error: 'Could not load the Cinematic view.' });
		return null;
	}
	t.imported = now();
	await contextIdle(2000, () => wanted); // a sky still on its way (a scene that opens): made now it costs no second start
	keepSwitchedShadows(W);
	if (!wanted) return patchState({ mode: 'off' }), null;
	// 1. what lives only on the WebGL context, copied out while it is alive
	const env = captureEnvironment(gl, scene);
	if (app?.cover) {
		app.cover = false; // once: a start that begins again has no picture to keep
		await keepLastPicture(gl);
	}
	// 2. the WebGL renderer's GPU state goes (one renderer in memory at a time), and with it its generation's
	//    dispose listeners on every live object (render/generations.js: the ~3 MB-per-trip leak)
	const glDied = glGenerationEnding(gl, scene);
	await releaseMainContext(gl);
	glDied();
	t.released = now();
	// 3. a canvas of its own over the WebGL one
	const glCanvas = gl.domElement;
	const canvas = document.createElement('canvas');
	canvas.id = 'cinematic-canvas';
	canvas.setAttribute('aria-hidden', 'true');
	canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;pointer-events:none;display:block';
	glCanvas.parentElement.insertBefore(canvas, lastPicture());
	glCanvas.style.opacity = '0';
	const gpuEra = gpuGenerationStarting();
	/** @type {any} */
	const r = new W.WebGPURenderer({ canvas, antialias: false, alpha: false, powerPreference: 'high-performance' });
	live = { W, T, r, gpuEra, gl, scene, canvas, glCanvas, env, built: null, old: new Set(), swap: null, labels: null, fx: null, water: null, ro: null, errors: [], frames: 0, last: 0, drop: createDropWatch(), drops: 0, meter: createCostMeter(), settle: 0, costPending: false, mask: null, rebuilding: false, failing: false, camera: cam, t, sized: false, wake: null, pic: { errors: 0, checking: false, good: 0, watch: pictureWatch() } };
	const g = live;
	r.onDeviceLost = (/** @type {any} */ info) => {
		log.errors.push({ at: Math.round(now()), lost: String(info?.message ?? info?.reason ?? '') });
		void fail(LOST);
	};
	try {
		// a Mac's graphics process answers a start after an off late or never, unless something asks it
		awake?.end();
		awake = wakeGraphics({ afterOff: wasOff });
		const init = r.init();
		awake.from(0);
		const began = await waits.wait(init.then(() => true));
		awake?.rest();
		if (began === 'late') return await fail(SLOW), null;
		if (began === true && live) live.arraysBack = rememberArrays(r);
		else if (live) live.unanswered = true;
		// (asked for again meanwhile: the next turn starts it anew, never on a renderer that has not begun)
		if (began === 'off') return await teardown('not wanted'), null;
	} catch (e) {
		await fail(reasonOf(e, 'WebGPU did not start on this graphics card.'));
		return null;
	}
	t.init = now();
	if (!live) return null;
	if (!wanted) return await teardown('not wanted'), null;
	if (dropOnNextStart) {
		dropOnNextStart = false;
		if (r.backend?.device) dropInstance(r.backend.device);
	}
	guardDevice(r.backend?.device, live);
	hairInOnePiece(r);
	keepTrue(/** @type {any} */ (r)._nodes);
	lightsInOneOrder(/** @type {any} */ (r).lighting);
	keepPrograms(r);
	/** @type {any} */ (r).preparesNothing = plain;
	watchPreparing(r.backend?.device, live);
	r.backend?.device?.addEventListener?.('uncapturederror', (/** @type {any} */ ev) => {
		const msg = String(ev?.error?.message ?? ev).slice(0, 600);
		if (log.errors.length < 200) log.errors.push({ at: Math.round(now()), msg });
		g.pic.errors++;
		// 141.991: the canvas texture invalid before the first good frame (SwiftShader under debugCinematicSoftware):
		// every frame would fail the same way until the device is lost (~2-6 s), so fail now with its own reason
		if (!t.firstFrame && badCanvasError(msg)) void fail(BAD_CANVAS);
		else if (fatalGpuError(msg)) void fail(NO_COMPILE);
	});
	syncRenderer();
	const rect = glCanvas.getBoundingClientRect();
	// a place without a size (a start under a hidden panel, a window still opening): nothing is drawn until it has one.
	// Drawn at 1x1, the reflections' target was refused by the card and the view said "on" over a black picture
	live.sized = rect.width > 0 && rect.height > 0;
	r.setSize(Math.max(1, rect.width), Math.max(1, rect.height), false);
	live.ro = new ResizeObserver(() => {
		const b = glCanvas.getBoundingClientRect();
		if (b.width > 0 && b.height > 0 && live) {
			live.r.setSize(b.width, b.height, false);
			live.sized = true;
			live.wake?.();
			// a window that grew past 1440p loses High (its GI costs 39 ms at 4K)
			if (live.built && planKey(currentPlan(), bakedNow()) !== live.built.key) void rebuild();
		}
	});
	live.ro.observe(glCanvas);
	// W17: PCFSoftShadowMap is gone from the WebGPU renderer (r186): PCF, as the WebGL view asks for too
	r.shadowMap.enabled = gl.shadowMap.enabled;
	r.shadowMap.type = THREE.PCFShadowMap;
	// r187-leak-fix: the WebGL view left every light `shadow.autoUpdate = false` (render/shadowUpdates.js) and
	// three's WebGPU shadow node then never redraws its map. shadow-needsupdate: this view holds the wrapper and
	// drives its redraw-on-change itself, one renderHeldShadows per frame (every map redraws once on enter)
	holdShadowUpdates(true);
	useCopies(scene, env);
	padNewSkeletons();
	// C2-1: troika text draws as canvas-texture quads (troika's own SDF shader cannot run here); first, so
	// the stand-in scan already sees troika's draw switched off
	live.labels = createLabelQuads(W);
	live.labels.scan(scene);
	live.labels.tick();
	// C2-2 / C2-4: particles, bursts, bubbles and deformers drawn through TSL (before the stand-ins, which skip them)
	// rain and wetness: the marked materials' water, and the falling rain's twin (through fx)
	live.wet = createWetCover({ W, T, renderer: r });
	live.wet.scan();
	live.fx = createFxCover({ W, T, scene, glCanvas, wet: live.wet });
	live.fx.scan();
	live.lines = app?.noHairLines ? null : createHairLines({ W, T, renderer: r, scene, strandNodes }); // long hair up close (Basic keeps the ribbons)
	live.lines?.scan();
	live.relief = createReliefCover({ W, T, scene, wet: live.wet }); // deep relief: the marked materials' nodes
	live.relief.scan();
	// C2-3: water surfaces and tank bodies drawn through TSL (also before the stand-ins)
	// (debugCinematicNoWater: the water as the plain stand-in, the C2-2 view, for the frame-cost A/B)
	const viewState = app?.water;
	live.water = viewState && !app?.noWater ? createWaterCover({ W, T, scene, viewState, camera: () => live?.camera }) : null;
	live.water?.scan();
	const fx = live.fx;
	const water = live.water;
	live.swap = createSwapper(W, scene, { ...fx, covered: (/** @type {any} */ ob, /** @type {any} */ m) => fx.covered(ob, m) || !!water?.covered(ob, m) }, T);
	live.swap.scan();
	// 106: the objects with baked light flag their pixels (Global light and the screen AO leave them alone)
	live.mask = createBakeMask(T, scene);
	live.mask.scan();
	patchState({ notShown: notShownText(shownKinds(live.swap)) });
	try {
		const built = await build(currentPlan());
		// it failed meanwhile: the scene is given back, nothing may compile it any more
		if (!live || live.failing) return void built.dispose(), null;
		live.built = built;
		// the programs of the hair lines come after the first pictures (hairLines.js render): until then the ribbons draw all hair
		live.compiling = plain ? compileAsync(r, scene, cam) : built.prepare(scene);
		awake?.from(WAKE_PROGRAMS_MS); // until the first picture is there
		const made = await waits.wait(live.compiling.then(() => true));
		if (made !== true && live) live.unanswered = true; // it still runs: leaving ends it (stopCompile)
		if (made === 'late') return await fail(SLOW), null;
		if (made === 'off') return await teardown('not wanted'), null;
		if (made === true) {
			r.setRenderTarget(null);
			r.setMRT(null);
			if (live) live.compiling = null;
		}
	} catch (e) {
		log.errors.push({ at: Math.round(now()), msg: String(/** @type {any} */ (e)?.message ?? e).slice(0, 300), stack: String(/** @type {any} */ (e)?.stack ?? '').split('\n').slice(1, 7).join(' | ').slice(0, 900) });
		await fail(reasonOf(e, NO_COMPILE));
		return null;
	}
	if (!live || live.failing) return null;
	if (!wanted) return await teardown('not wanted'), null;
	if (live.redo) return await teardown('prepared wrong'), enterSteps();
	t.compiled = now();
	// 4. threlte's render task hands its frames to this renderer
	setViewOwner({ draw, canvas, renderer: r });
	const got = await firstPicture(live);
	if (!live || live.failing) return null; // G30 too: the device went away while the first frame was in flight
	if (!wanted) return await teardown('not wanted'), null;
	if (live.redo) return await teardown('prepared wrong'), enterSteps();
	if (got !== 'ok') {
		// never "on" over a black picture: no picture at all, or none the card took
		log.errors.push({ at: Math.round(now()), noPicture: { drawn: live.frames, errors: live.pic.errors } });
		await fail(live.frames ? BAD_PICTURES : NO_PICTURE);
		return null;
	}
	t.firstFrame = now();
	patchState({ mode: 'on', quality: live.built.quality, lighting: { gi: live.built.lighting.gi, ssr: live.built.lighting.ssr } });
	const rec = {
		dir: 'on',
		ms: { import: t.imported - t.start, release: t.released - t.imported, init: t.init - t.released, compile: t.compiled - t.init, firstFrame: t.firstFrame - t.compiled, total: t.firstFrame - t.start },
		env: env.kind,
		standIns: live.swap.swapped,
		quality: live.built.quality
	};
	log.switches.push(rec);
	live.shown = true;
	if (live.redo) setTimeout(startAgain);
	return rec;
}

/** how long a start waits for its first picture (e2e shortens it) */
let firstMs = FIRST_PICTURE_MS;
/** e2e: a fault as it was: 'unsized' = the view draws at 1x1 and its reflections' target is small, 'dead' = it draws nothing @type {'' | 'unsized' | 'dead'} */
let testFault = '';
/** a hidden page and a place without a size draw nothing, and that is no fault of the view @param {any} g */
const canDraw = (g) => (g.sized || testFault === 'unsized') && document.visibilityState !== 'hidden';

/**
 * The first picture the card took. Its wait runs only while the view can draw, and ends at once when the start is
 * not wanted any more, failed, or is thrown away (cinematicCore firstWait counts it). 'none' = the time is over: no picture, or only refused ones.
 * @param {any} g @returns {Promise<'ok' | 'none' | 'stop'>}
 */
function firstPicture(g) {
	return new Promise((resolve) => {
		const over = firstWait(firstMs, now());
		/** @type {any} */
		let timer = 0;
		const look = () => {
			clearTimeout(timer);
			const end = over({ now: now(), held: !canDraw(g) || g.pic.watch.making(), checking: g.pic.checking });
			const out = live !== g || g.failing || g.redo || !wanted ? 'stop' : g.pic.good ? 'ok' : end ? 'none' : '';
			if (!out) return void (timer = setTimeout(look, 100));
			g.wake = null;
			resolve(out);
		};
		g.wake = look;
		look();
	});
}

/**
 * Was the picture just drawn taken by the card? Asked when the card has finished it, one picture at a time: no error
 * since it was drawn = a good one. Refused pictures for seconds: cinematicCore pictureWatch says what then.
 * @param {any} g
 */
function checkPicture(g) {
	const p = g.pic;
	if (p.checking) return;
	const q = g.r.backend?.device?.queue;
	const errors = p.errors;
	const done = () => {
		p.checking = false;
		if (live !== g || g.failing) return;
		const ok = p.errors === errors;
		if (ok) p.good++;
		const what = p.watch.answer({ now: now(), ok, shown: !!g.shown, busy: g.rebuilding });
		if (what === 'remake') {
			log.errors.push({ at: Math.round(now()), remade: p.errors });
			void rebuild().finally(() => p.watch.made(now()));
		} else if (what === 'off') return void fail(BAD_PICTURES);
		g.wake?.(); // a start looks at each answer: between two pictures the card has nothing left to say
	};
	p.checking = true;
	try {
		// (the errors of a picture reach the page before the card's "done" for it; one more turn for those in the same batch)
		if (q?.onSubmittedWorkDone) q.onSubmittedWorkDone().then(() => setTimeout(done), () => (p.checking = false));
		else setTimeout(done);
	} catch (e) {
		p.checking = false;
		void fail(reasonOf(e, LOST)); // G30: the instance is gone
	}
}

/** what this window draws: the asked step capped by its size, the two switches (106 S3), lowered by the drop */
function currentPlan() {
	const p = get(cinematicPrefs);
	return lightingPlan({ asked: p.quality, pixels: live ? drawnPixels(live.r, live.glCanvas) : 0, drops: live?.drops ?? 0, reflections: p.reflections, globalLight: p.globalLight });
}

/** The picture reads the mask of hair and baked light from the start: put together again at the first hair, it made every program of the scene anew. It costs no texture (the velocity's spare channel) */
const bakedNow = () => !live?.mask?.offForTest;

/** @param {ReturnType<typeof lightingPlan>} pl */
async function build(pl) {
	const baked = bakedNow();
	// the water pass and the underwater look exist only while there is water to draw: a scene with none gets the
	// pipeline it had before C2-3, unchanged (draw() rebuilds when water appears or goes)
	const withWater = !!live.water && live.water.count > 0;
	const withLines = !!live.lines && pl.quality !== 'basic';
	const look = lookForView();
	const b = await buildPipeline({ look, W: live.W, T: live.T, renderer: live.r, scene: live.scene, camera: live.camera, quality: pl.quality, lighting: pl, baked, outline: viewSelection, smallTargets: testFault === 'unsized', fx: live.fx, water: withWater ? live.water : null, lines: withLines ? live.lines : null });
	return Object.assign(b, { key: planKey(pl, baked), plan: pl, withWater, withLines, look: lookKey(look) });
}

/**
 * 106 (no double light): marks every material that carries Pro look's baked light (98 bakeApply: its `lightMap` is the
 * bake atlas, `userData.bake`) with the MRT override that flags its pixels, for the view's lifetime. The WebGPU renderer
 * copies a WebGL material's own properties into its node material on each build, so the override reaches it; the
 * WebGL renderer never reads `mrtNode`, and no serializer writes it (Material.toJSON lists its fields).
 * @param {any} T three/tsl @param {any} scene
 */
function createBakeMask(T, scene) {
	/** @type {any} */
	let node = null;
	/** @type {any} */
	let ground = null;
	/** @type {Set<any>} */
	const marked = new Set();
	/** @param {any} m */
	const isBaked = (m) => m?.lightMap?.userData?.bake === true;
	/** hair carries its own shade between the locks (hairCover.js `under`), as in the standard view: the screen AO on top
	 * shaded it twice, and only the ribbons, never the lines laid over the picture @param {any} o */
	const ownShade = (o) => o.name === 'hair-strands' && !!o.strandUniforms;
	const api = {
		/** e2e (106): the counterfactual run, the mask switched off and kept off */
		offForTest: false,
		/** @returns {boolean} the set changed */
		scan() {
			if (api.offForTest) return false;
			/** @type {Set<any>} */
			const seen = new Set();
			scene.traverse((/** @type {any} */ o) => {
				if (!o.isMesh) return;
				for (const m of Array.isArray(o.material) ? o.material : [o.material]) if (isBaked(m) || ownShade(o) || m?.userData?.groundRim || m?.userData?.groundRuns) seen.add(m);
			});
			let changed = false;
			for (const m of seen) {
				if (marked.has(m)) continue;
				m.mrtNode = m.userData.groundRuns ? (ground ??= groundMrt(T)) : (node ??= bakedMrt(T));
				m.needsUpdate = true;
				marked.add(m);
				changed = true;
			}
			for (const m of [...marked]) {
				if (seen.has(m)) continue;
				if (m.mrtNode === node || m.mrtNode === ground) delete m.mrtNode;
				m.needsUpdate = true;
				marked.delete(m);
				changed = true;
			}
			return changed;
		},
		count: () => marked.size,
		undo() {
			for (const m of marked) {
				if (m.mrtNode === node || m.mrtNode === ground) delete m.mrtNode;
				m.needsUpdate = true;
			}
			marked.clear();
		}
	};
	return api;
}

/** The old picture's targets go once nothing is prepared for them any more: thrown away under a head whose programs were being made, those came out wrong and the view started again
 * @param {any} g @param {any} old */
function retire(g, old) {
	const until = now() + 10000;
	g.old.add(old);
	const look = () => {
		if (!g.old.has(old)) return;
		if (live === g && now() < until && (fine.making > 0 || g.compiling || g.lines?.preparing())) return void setTimeout(look, 200);
		g.old.delete(old);
		old.dispose();
	};
	look();
}

/** the longest anything waits for them */
const HANDS_MS = 8000;

/** For a picture that is taken at once: a colour by hand from a moment ago is in it, also in a tab nobody looks at, where nothing had even begun.
 * It looks at the tree (that tells scalp and strands of their colours) and draws nothing: no head that waits = it returns at once. A film has the colours
 * after that one look (colourHeads). Longer than HANDS_MS nobody waits: the picture then makes what is missing. Call it before anything else is prepared. @param {any} g */
export async function handsReady(g = live) {
	const end = now() + HANDS_MS;
	while (g?.built && live === g && !g.failing) {
		arraysChanged(); // a record tells of its change a moment later
		tickArraysLazy(get(objectsGroup), now());
		// as draw() does: without a picture nobody else gives a new head this view's materials
		g.wet?.scan();
		g.fx?.scan();
		if (g.lines?.scan()) g.mask?.scan();
		const waits = () => hairComing() || g.fx?.handsComing() || g.lines?.handsWait();
		if (!waits()) return;
		colourHeads(g);
		if (!waits()) return;
		if (now() >= end) return g.handPut?.(true);
		await Promise.race([g.compiling?.catch(() => {}), new Promise((r) => setTimeout(r, g.compiling ? end - now() : 50))].filter(Boolean));
	}
}

/** Heads that got their first colour by hand (hairCover.js handJob): the programs of the head, its ribbons and its lines are made beside the
 * drawing, one after the other, and all are taken over between two pictures. A head keeps them when its colours go. @param {any} g */
function colourHeads(g) {
	const busy = g.compiling || g.rebuilding || fine.making > 0 || g.lines?.preparing();
	const now1 = plain || filming(); // a film shows every picture: none without the colour
	if ((busy && !now1) || g.failing || g.redo) return;
	const { built } = g;
	const jobs = [...(g.fx?.handJobs((/** @type {any} */ o) => built.prepare(o, g.scene)) ?? []), ...(g.lines?.handJobs(built.camera, g.scene) ?? [])];
	if (!jobs.length) return;
	let over = false;
	const put = (force = false) => {
		if (over || live !== g) return;
		over = true;
		// made for a picture that is no more, or water came: once more, but nobody waits for ever
		if (!now1 && !force && (g.built !== built || g.rebuilding || jobs.some((j) => j.stale())) && (g.handTries = (g.handTries ?? 0) + 1) < 3) return;
		g.handTries = 0;
		for (const j of jobs) {
			// its shadow is the same with colours: three made it once more for every new version of a material
			g.r._getShadowNodes?.(j.material);
			const shadow = g.r._cacheShadowNodes?.get(j.material);
			j.put();
			if (shadow) shadow.version = j.material.version;
		}
		log.hands.push({ at: Math.round(now()), jobs: jobs.length });
	};
	if (now1) return put();
	g.handPut = put;
	const limit = setTimeout(put, HANDS_MS);
	const made = (async () => {
		for (const j of jobs) {
			await new Promise((r) => setTimeout(r)); // never in a picture
			if (live !== g) return;
			await j.prepare().catch((/** @type {any} */ e) => void log.errors.push({ at: Math.round(now()), hand: String(e?.message ?? e).slice(0, 300) })); // the next picture makes it
		}
	})().then(() => {
		clearTimeout(limit);
		if (g.compiling === made) g.compiling = null;
		put();
		if (live !== g) for (const j of jobs) j.drop();
		else setTimeout(() => jobs.forEach((j) => j.drop()), 3000); // the pictures have taken them over by then
	});
	g.compiling = made; // leaving the view waits for it, a new light and a new pipeline's old one too
}

/** a new pipeline beside the old one (the old keeps drawing until the new one is ready) */
async function rebuild() {
	const g = live;
	if (!g || g.rebuilding) return;
	g.rebuilding = true;
	endRebuild(g);
	try {
		const pl = currentPlan();
		const next = await build(pl);
		// it came after its view went off: never into the next one
		if (live !== g) return next.dispose();
		const old = live.built;
		live.built = next;
		if (old) retire(live, old);
		live.drop.reset();
		// the first frames of a new pipeline compile: not what the passes cost
		live.settle = live.frames + 30;
		patchState({ quality: pl.quality, dropped: live.drops, off: pl.off, stepped: stepText(pl), lighting: { gi: pl.gi, ssr: pl.ssr } });
	} catch (e) {
		if (live === g) void fail(NO_COMPILE);
	} finally {
		g.rebuilding = false;
	}
}

/** a rebuild waits for its parts without a limit: with only refused pictures meanwhile the view goes off (cinematicCore rebuildWait) @param {any} g */
function endRebuild(g) {
	const over = rebuildWait(now());
	const look = () => {
		if (live !== g || g.failing || !g.rebuilding) return;
		const why = over({ now: now(), held: !canDraw(g), shown: !!g.shown, refused: g.pic.watch.refused() });
		if (why) void fail(why);
		else setTimeout(look, 100);
	};
	setTimeout(look, 100);
}

/** the renderer follows the WebGL one's look settings and pixel ratio (they move while the view is on) */
function syncRenderer() {
	const { r, gl } = live;
	if (r.getPixelRatio() !== gl.getPixelRatio()) r.setPixelRatio(gl.getPixelRatio());
	r.toneMapping = gl.toneMapping;
	r.toneMappingExposure = gl.toneMappingExposure;
	r.outputColorSpace = gl.outputColorSpace;
}

/** one frame, from threlte's render task @param {number} _delta */
function draw(_delta) {
	const g = live;
	if (!g?.built || g.failing || g.redo || (!g.sized && testFault !== 'unsized') || testFault === 'dead') return;
	const c = app?.camera() || g.camera;
	if (c !== g.camera) {
		g.camera = c;
		void rebuild();
	}
	syncRenderer();
	useCopies(g.scene, g.env);
	// what is being prepared beside the drawing leaves its own target and outputs set between its steps
	g.r.setRenderTarget(null);
	g.r.setMRT(null);
	const a = now();
	// every frame: a burst fires and is gone in half a second, so its twin must exist the frame it appears
	g.wet?.scan();
	g.fx?.scan();
	if (g.lines?.scan()) g.mask?.scan(); // before its programs are made, not a second later
	// the first hair (or baked light) came, or the last went: the picture is put together with its mask, or without. Left out, the screen's shade lay on the hair's own: spikes were pale and flat
	if (g.built.baked !== bakedNow() && !g.rebuilding) void rebuild();
	if (g.lookCamera !== undefined && g.lookCamera !== lookCameraUuid()) void followLook(); // a cut to a camera with a Look of its own
	g.relief?.scan();
	g.swap?.tick();
	colourHeads(g);
	try {
		g.water?.scan();
		// water added to (or the last of it removed from) the scene: the pipeline with (or without) the water pass
		if (g.water && g.built && !g.rebuilding && (g.water.count > 0) !== !!g.built.withWater) void rebuild();
	} catch (e) {
		if (log.errors.length < 200) log.errors.push({ at: Math.round(a), water: String(/** @type {any} */ (e)?.message ?? e).slice(0, 300) });
	}
	try {
		g.labels?.tick();
	} catch (e) {
		if (log.errors.length < 200) log.errors.push({ at: Math.round(a), labels: String(/** @type {any} */ (e)?.message ?? e).slice(0, 300) });
	}
	try {
		g.water?.beforeRender();
		if (!g.built.withLines) g.lines?.rest(); // here, not when it is built: until then the old pipeline takes the hair for its lines
		renderHeldShadows(g.scene, g.camera, () => g.built.render());
	} catch (e) {
		if (log.errors.length < 200) log.errors.push({ at: Math.round(a), render: String(/** @type {any} */ (e)?.message ?? e).slice(0, 300) });
	} finally {
		g.water?.afterRender();
	}
	if (g.last) {
		const ms = a - g.last;
		log.frames.push(ms);
		if (log.frames.length > 6000) log.frames.splice(0, 3000);
		// a film waits for each picture: slow is no reason to draw it worse, nor for a step in the middle of it
		if (isOpening(loading(), fine.making, g.pic.good)) g.quiet = a + OPENING_MS;
		if (filming()) g.drop.reset();
		else if (g.drop.feed(ms, a, a < (g.quiet ?? 0)) && g.built.plan.steps > 0 && !g.rebuilding) {
			g.drops++;
			void rebuild();
		}
	}
	g.last = a;
	sampleCost(g, a);
	g.frames++;
	checkPicture(g);
	// about once a second: stand-ins for what arrived since (BEFORE it draws as an opaque fallback next frame)
	if (g.frames % 60 === 0) rescan(g);
}

/**
 * 106 S3: what each pass costs here. Every 4th frame, the work from the frame's start until the GPU finished it
 * (onSubmittedWorkDone) is filed under the frame's configuration; once a pass has frames with and without it, its
 * cost is kept for this device (cinematicCosts) and the menu shows it.
 * @param {any} g @param {number} a the frame's start
 */
function sampleCost(g, a) {
	const q = g.r.backend?.device?.queue;
	if (!q?.onSubmittedWorkDone || g.costPending || g.frames < g.settle || g.frames % 4) return;
	const lit = g.built.lighting;
	g.costPending = true;
	q.onSubmittedWorkDone().then(
		() => {
			g.costPending = false;
			if (live !== g || costKey(g.built.lighting) !== costKey(lit) || g.frames < g.settle) return;
			g.meter.feed(lit, now() - a);
		},
		() => (g.costPending = false)
	);
	if (g.frames % 120) return;
	const pixels = drawnPixels(g.r, g.glCanvas);
	cinematicCosts.update((c) => {
		let out = c;
		for (const k of LIGHT_SWITCHES) {
			const ms = g.meter.cost(k, lit);
			if (ms == null) continue;
			const was = c[k] ? (c[k].ms * pixels) / c[k].pixels : -1;
			if (Math.abs(was - ms) < 0.3) continue;
			out = { ...out, [k]: { ms: Math.round(ms * 10) / 10, pixels } };
		}
		return out;
	});
}

/** @param {any} g */
function rescan(g) {
	g.swap.scan();
	g.mask?.scan(); // a bake applied or removed while the view is on: draw() puts the mask in or takes it out
	g.labels?.scan(g.scene);
	const after = notShownText(shownKinds(g.swap));
	void followLook();
	if (after !== (get(cinematicState).notShown ?? '')) patchState({ notShown: after }); // against what stands there: a fog switched on between two looks was never named
}

/** turn the view off (the standard view draws again) @param {{ reason?: string }} [o] */
export function leaveCinematic(o = {}) {
	wanted = false;
	live?.wake?.(); // a start that waits for its first picture ends now
	starting?.stop(); // a start that still waits for the card ends now: off never waits behind it
	return inTurn(() => (wanted ? null : teardown(o.reason ?? null)));
}

/** @param {string | null} reason */
async function teardown(reason) {
	dropLastPicture();
	const g = live;
	if (!g) {
		patchState({ mode: 'off' });
		return null;
	}
	live = null;
	const t0 = now();
	patchState({ mode: 'leaving' });
	setViewOwner(null);
	g.wake?.();
	g.ro?.disconnect();
	await stopCompile(g.r, g.compiling, g.unanswered ? 1000 : undefined); // before anything of the scene is given back (a card that does not answer is not waited for)
	for (const b of g.old) b.dispose();
	g.old.clear();
	g.built?.dispose();
	g.lines?.dispose();
	g.fx?.undo();
	g.relief?.undo();
	g.wet?.undo();
	g.water?.undo();
	g.swap?.undo();
	g.mask?.undo();
	g.labels?.undo();
	// (a card that answers its start only now, after the view has left: three's dispose waits for that answer and gives the device back)
	try {
		g.r.dispose();
	} catch (e) {
		log.errors.push({ at: Math.round(now()), msg: 'dispose: ' + String(e).slice(0, 200) });
	}
	gpuGenerationEnded(g.gpuEra);
	g.canvas.remove();
	const t1 = now();
	glGenerationStarting();
	g.arraysBack?.(); // before the standard view uploads them again
	const restored = await restoreMainContext(g.gl);
	wasOff = true;
	g.wet?.giveBack();
	const envBack = restoreEnvironment(g.gl, g.scene, g.env);
	const shadowsBack = giveShadowMapsBack(g.scene);
	holdShadowUpdates(false);
	const camerasBack = giveCamerasBack(g.gl, g.scene, [g.camera, app?.camera?.()]);
	g.glCanvas.style.opacity = '';
	const held = flushHeldDisposals();
	patchState({ mode: 'off', notShown: '', dropped: 0, off: [], stepped: '', lighting: { gi: false, ssr: false } });
	const rec = { dir: 'off', reason, restored, held, env: { kind: g.env?.kind, ...envBack }, shadowMaps: shadowsBack, cameras: camerasBack, ms: { dispose: t1 - t0, restore: now() - t1, total: now() - t0 } };
	log.switches.push(rec);
	return rec;
}

/**
 * three's WebGPU shadow node writes ITS render target into `light.shadow.map`, and the WebGL shadow pass
 * only makes its own when that is null: after a trip the WebGL renderer kept drawing shadows into the
 * WebGPU renderer's (disposed) target. Every light that holds a non-WebGL map gets null back.
 * @param {any} scene @returns {number} how many were handed back
 */
function giveShadowMapsBack(scene) {
	let n = 0;
	scene.traverse((/** @type {any} */ o) => {
		const map = o.isLight ? o.shadow?.map : null;
		if (!map || map.isWebGLRenderTarget) return;
		try {
			map.depthTexture?.dispose?.();
			map.dispose?.();
		} catch {
			/* the WebGPU renderer that owned it is gone already */
		}
		o.shadow.map = null;
		n++;
	});
	return n;
}

/**
 * The WebGPU renderer moves every camera it draws through to ITS depth range ([0, 1]: `coordinateSystem` +
 * a new projection matrix) — the view's camera, its sub-cameras and every light's shadow camera — and the
 * WebGL renderer never moves them back. Left like that, the standard view drew its shadow maps with the
 * wrong depth mapping and lost most of its shadows (Tavern: mean luma 39.4 -> 45.8 after one trip).
 * @param {any} gl @param {any} scene @param {any[]} extra cameras outside the scene graph
 * @returns {number} how many were moved back
 */
function giveCamerasBack(gl, scene, extra) {
	const system = gl.coordinateSystem;
	/** @type {Set<any>} */
	const cams = new Set(extra.filter(Boolean));
	scene.traverse((/** @type {any} */ o) => {
		if (o.isCamera) cams.add(o);
		if (o.isLight && o.shadow?.camera) cams.add(o.shadow.camera);
	});
	for (const c of [...cams]) for (const sub of c.cameras ?? []) cams.add(sub);
	let n = 0;
	for (const c of cams) {
		if (!c?.isCamera || c.coordinateSystem === system) continue;
		c.coordinateSystem = system;
		c.updateProjectionMatrix?.();
		n++;
	}
	return n;
}

/** the quality step changed in the menu, or a film is about to be made: what was picked, without the steps down
 * @returns {Promise<void> | undefined} */
export function requalify() {
	if (!live) return;
	live.drops = 0;
	return rebuild();
}

/** the scene's own Look came, went or changed, or its switch was pressed: another program only for another curve or order */
export function followLook() {
	const g = live;
	if (!g?.built) return;
	g.lookCamera = lookCameraUuid();
	const look = lookForView();
	if (lookKey(look) !== (g.built.look ?? '')) return g.rebuilding ? undefined : rebuild(); // (being put together: the next look at it finds it)
	if (look) g.built.setLook(look);
}

/**
 * The view's frame as pixels, for Photo mode: drawn at `width` x `height` through the same pipeline
 * (same resolution rules as the view: High is not drawn above 1440p-equivalent), then read back.
 * @param {{ width: number, height: number }} plan @returns {Promise<Blob | null>}
 */
export async function viewStill(plan) {
	const g = live;
	if (!g?.built) return null;
	// a colour by hand from a moment ago belongs in it
	await handsReady(g);
	if (live !== g) return null;
	const { r, glCanvas } = g;
	const pr = r.getPixelRatio();
	const b = glCanvas.getBoundingClientRect();
	// the view's resolution rules: no full-resolution GI above 1440p-equivalent
	const capped = effectiveQuality(g.built.quality, plan.width * plan.height, 0);
	const prefs = get(cinematicPrefs);
	const built = capped === g.built.quality ? g.built : await build(lightingPlan({ asked: capped, pixels: plan.width * plan.height, reflections: prefs.reflections, globalLight: prefs.globalLight }));
	try {
		// the still's size: the canvas resized for one frame (the next resize puts it back)
		r.setPixelRatio(1);
		r.setSize(plan.width, plan.height, false);
		g.camera.aspect !== undefined && ((g.camera.aspect = plan.width / plan.height), g.camera.updateProjectionMatrix());
		// TRAA accumulates: a few frames settle the image
		for (let i = 0; i < 8; i++) renderWith(g, built);
		await r.backend?.device?.queue?.onSubmittedWorkDone?.();
		renderWith(g, built);
		const blob = await new Promise((resolve) => g.canvas.toBlob(resolve, 'image/png'));
		return /** @type {Blob | null} */ (blob);
	} finally {
		if (built !== g.built) built.dispose();
		r.setPixelRatio(pr);
		r.setSize(b.width, b.height, false);
		if (g.camera.aspect !== undefined) {
			g.camera.aspect = b.width / Math.max(1, b.height);
			g.camera.updateProjectionMatrix();
		}
	}
}

/** pictures the smoothing over frames needs before edges are clean */
const SHOT_FRAMES = 8;
/** how long a screenshot waits for the view to finish switching on or off */
const SHOT_PATIENCE_MS = 30000;
/** @type {Promise<any>} one screenshot at a time */
let shots = Promise.resolve();

/**
 * A screenshot (agent/screenshot.js) while this view is on. The WebGL context is given away then, so nothing the standard
 * renderer draws can be read: every pixel came back 0. The picture is drawn by THIS renderer from the shot's own camera, onto a
 * canvas of its own through a pipeline of its own (the lightest quality), so the person's canvas, size and picture stay.
 * @param {{ camera: any, width: number, height: number, exposure?: number, plain?: boolean, hide: () => () => void }} o
 *   `hide` sets the scene up for the picture: called around the synchronous drawing only. `plain` = the shot brings its own
 *   light or material, so nothing is prepared for the scene's
 * @returns {Promise<{ canvas: HTMLCanvasElement, notShown: string } | null>} `notShown` = the chip's words: what this view draws as a plain stand-in. null = the view went off meanwhile and the standard renderer draws again
 */
export function viewShot(o) {
	const mine = shots.then(() => shotOf(o));
	shots = mine.catch(() => {});
	return mine;
}

/** New hair is hidden until its programs are made, and they are asked for only once the view has drawn its head (hairStrands.js later): a head
 * nobody looks at was bald in the AI's picture. For that picture alone it is there, in the place of what it takes over from. @param {any} scene @returns {() => void} the way back */
function showWaiting(scene) {
	/** @type {[any, any, boolean][]} */
	const shown = scene.children.filter((/** @type {any} */ c) => c.name === 'hair-strands' && c.waits).map((/** @type {any} */ c) => [c, c.takesOver, !!c.takesOver?.visible]);
	for (const [c, old] of shown) {
		c.visible = c.inShot = true;
		if (old) old.visible = false;
	}
	return () => {
		for (const [c, old, was] of shown) {
			c.visible = !c.waits;
			c.inShot = false;
			if (old) old.visible = was;
		}
	};
}

/** @param {Parameters<typeof viewShot>[0]} o */
async function shotOf(o) {
	const until = now() + SHOT_PATIENCE_MS;
	// being switched on or off, or something is being prepared: two preparations at once take each other's target
	const settled = async () => {
		while (mainContextReleased() && (!cinematicOn() || !live.shown || live.compiling)) {
			if (now() > until) throw new Error('No picture: the Cinematic view is still being switched on or off in this tab. Try again in a moment.');
			await new Promise((r) => setTimeout(r, 50));
		}
	};
	await settled();
	await handsReady(); // hair and a colour by hand from a moment ago belong in it (only a view that is on can say what is missing)
	await settled();
	if (!mainContextReleased()) return null;
	const g = live;
	rescan(g); // what came since the view's last picture
	const { W, T, r } = g;
	const quality = 'basic';
	const water = g.water && g.water.count > 0 ? g.water : null;
	/** the water and the particles read the scene picture of the pipeline that draws them @param {any} b */
	const readFrom = (b) => {
		const p = b?.nodes?.scenePass;
		if (!p) return;
		if (b.withWater || b.nodes.waterPass) g.water?.setSceneTextures(p.getTexture('output'), p.getTexture('depth'));
		g.fx?.setSceneDepth(p.getTexture('depth'));
		g.fx?.setWaterDepth?.(b.nodes.waterPass?.getTexture('depth') ?? null);
		g.fx?.setHair?.(b.withLines ? g.lines?.texture ?? null : null);
	};
	const canvas = document.createElement('canvas');
	const target = new W.CanvasTarget(canvas);
	target.setSize(o.width, o.height, false);
	/** draw onto the shot's canvas, then hand the renderer back as it was @template X @param {() => X} f @returns {X} */
	const onOwnCanvas = (f) => {
		const was = { canvas: r.getCanvasTarget(), target: r.getRenderTarget(), mrt: r.getMRT(), exposure: r.toneMappingExposure };
		r.setCanvasTarget(target);
		r.setRenderTarget(null);
		r.setMRT(null);
		try {
			return f();
		} finally {
			r.setCanvasTarget(was.canvas);
			r.setRenderTarget(was.target);
			r.setMRT(was.mrt);
			r.toneMappingExposure = was.exposure;
		}
	};
	/** @type {any} */
	let built = null;
	try {
		built = await buildPipeline({ look: lookForView(), W, T, renderer: r, scene: g.scene, camera: o.camera, quality, baked: bakedNow(), fx: g.fx, water });
		readFrom(g.built); // before the view's next picture
		if (!o.plain && live === g && !g.compiling) {
			const hairBack = showWaiting(g.scene); // what is to be made is noted down at once
			let made;
			try {
				made = onOwnCanvas(() => built.prepare(g.scene)).catch(() => {}); // what could not be prepared is made by the picture
			} finally {
				hairBack();
			}
			g.compiling = made; // leaving the view waits for it
			await made;
			if (g.compiling === made) g.compiling = null;
		}
		const draw = () => {
			if (live !== g || g.failing || !g.built) throw new Error('No picture: the Cinematic view was switched while it was drawn. Try again.');
			// every step taken is undone, whatever throws on the way in or on the way back: a draft that stayed out of the scene was lost work
			/** @type {unknown[]} what the steps back threw: the first is told once all of them ran */
			const late = [];
			const back = (/** @type {(() => void) | undefined} */ f) => {
				try {
					f?.();
				} catch (e) {
					late.push(e);
				}
			};
			const hairBack = showWaiting(g.scene); // before `hide`: that leaves out the hair of what is not in the picture
			try {
				const restore = o.hide();
				try {
					const linesBack = g.lines?.aside();
					try {
						water?.scan(o.camera); // under water or over it: the shot's camera, wherever the person is
						readFrom(built);
						onOwnCanvas(() => {
							if (o.exposure !== undefined) r.toneMappingExposure = o.exposure;
							g.water?.beforeRender();
							try {
								for (let i = 0; i < SHOT_FRAMES; i++) renderHeldShadows(g.scene, o.camera, () => built.render());
							} finally {
								g.water?.afterRender();
							}
						});
					} finally {
						back(linesBack);
						back(() => readFrom(g.built));
					}
				} finally {
					back(restore);
				}
			} finally {
				back(hairBack);
				back(() => water?.scan());
			}
			if (late.length) throw late[0]; // the drawing itself went well (its own error is the one told otherwise)
		};
		const out = await drawnPicture(canvas, draw);
		return { canvas: out, notShown: get(cinematicState).notShown ?? '' };
	} finally {
		built?.dispose();
		target.dispose();
	}
}

/**
 * One frame outside the frame loop (a still, an e2e grab): the water placeholders are hidden for it as in draw().
 * @param {any} g @param {any} built */
function renderWith(g, built) {
	// as in draw(): what is being prepared leaves its own set, and a photo's picture asked for programs that do not fit
	g.r.setRenderTarget(null);
	g.r.setMRT(null);
	g.water?.beforeRender();
	if (!built.withLines) g.lines?.rest();
	try {
		renderHeldShadows(g.scene, g.camera, () => built.render());
	} finally {
		g.water?.afterRender();
	}
}

/** Until nothing is being prepared here: what is started then starts at once (render/lightArrival.js), at most `ms` */
export async function preparedAll(/** @type {number} */ ms) {
	const end = now() + ms;
	for (let busy; now() < end && (busy = live && (live.compiling ?? compilesEnd(live.r))); )
		await Promise.race([busy.catch(() => {}), new Promise((r) => setTimeout(r, Math.max(0, end - now())))]);
}

/**
 * light-add-freeze: the programs the scene asks for once the lights of `lit` are its own, made beside the drawing (render/lightArrival.js: `lit` is the scene
 * seen with one more light). null = nothing is prepared here: the view is off, starting, being rebuilt, or prepares nothing.
 * @param {any} lit @returns {{ lights: any[], done: Promise<any>, drop: () => void } | null}
 */
export function prepareLights(lit, around = (/** @type {() => any} */ f) => f()) {
	const g = live;
	if (!g?.built || g.failing || g.compiling || g.rebuilding || plain) return null;
	/** @type {Promise<any>[]} */
	const all = [];
	try {
		all.push(g.built.prepare(lit, lit, around));
		// (the lines' programs come after the scene's: render/compile.js)
		const lines = g.lines?.prepareLights(g.built.camera, lit, around);
		if (lines) all.push(lines);
	} catch {
		// what could not be started is made by the first picture, as before
	}
	const node = g.r.lighting?.getNode?.(lit);
	const done = Promise.allSettled(all).then((res) => ({ failed: res.filter((x) => x.status === 'rejected').length }));
	g.compiling = done; // leaving the view waits for it
	void done.then(() => {
		if (g.compiling === done) g.compiling = null;
	});
	return {
		lights: node?.getLights?.() ?? [],
		done,
		// what was made for `lit` is held by its own list of lights: let go, the programs stay only with the pictures that use them
		drop: () => void (live === g && node?.dispose?.())
	};
}

/** is the view drawing right now */
export function cinematicOn() {
	return !!live?.built && !live.failing;
}

/** e2e / debug: what the view is doing and what it cost (the debug hook: `__stores.cinematicState.cinematicView()`) */
export function cinematicDebug(reset = false) {
	const f = log.frames.filter((x) => x < 1000);
	const out = {
		on: cinematicOn(),
		quality: live?.built?.quality ?? null,
		drops: live?.drops ?? 0,
		lighting: live?.built?.lighting ?? null,
		planKey: live?.built?.key ?? null,
		baked: live?.mask?.count() ?? 0,
		/** is the picture put together with that mask? */
		masked: !!live?.built?.baked,
		costSamples: live?.meter?.counts() ?? null,
		frames: { n: f.length, median: quantile(f, 0.5), p95: quantile(f, 0.95) },
		switches: log.switches.slice(-40),
		errors: log.errors.slice(-60),
		/** the pictures the view drew of its own (a photo's are not among them) */
		pictures: live?.frames ?? 0,
		/** when heads took over their programs that read colours by hand */
		hands: log.hands.slice(-20),
		memory: live ? { ...live.r.info.memory } : null,
		labels: live?.labels ? live.labels.stats() : null,
		fx: live?.fx ? live.fx.stats() : null,
		hairLines: live?.lines?.state ?? null,
		relief: live?.relief ? live.relief.stats() : null,
		water: live?.water ? live.water.stats() : null,
		wet: live?.wet ? live.wet.stats() : null,
		generations: generationStats(),
		/** what waits for the WebGL context, and the sky the view draws */
		context: { jobs: mainContext.jobs, waits: !!mainContext.waits, sky: String(live?.scene.environment?.standsFor?.name ?? '') },
		adapter: live?.r?.backend?.adapter?.info ? { vendor: live.r.backend.adapter.info.vendor, architecture: live.r.backend.adapter.info.architecture, description: live.r.backend.adapter.info.description } : null,
		state: get(cinematicState)
	};
	if (reset) log.frames = [];
	return out;
}

/** The frame on screen, as a canvas of its own (the viewport menu's screenshot) @returns {Promise<HTMLCanvasElement | null>} null = the view is not drawing right now */
export async function viewFrame() {
	if (!cinematicOn() || !live.shown) return null;
	await nextFrame();
	if (!cinematicOn()) return null;
	const g = live;
	return drawnPicture(g.canvas, () => {
		if (live !== g || !g.built) throw new Error('No picture: the Cinematic view was switched while it was drawn. Try again.');
		renderWith(g, g.built);
	});
}

/** e2e: the view's canvas as a PNG data URL (the next frame) */
export async function grabCinematic() {
	if (!live?.built) return null;
	await nextFrame();
	// a WebGPU canvas reads blank once its frame was presented: draw and read in the same task
	renderWith(live, live.built);
	return live.canvas.toDataURL('image/png');
}

/** e2e: a lost device, simulated (three r186 ignores a loss whose reason is 'destroyed', so the handler runs by hand) */
export async function loseDeviceForTest() {
	const g = live;
	if (!g) return { error: 'not on' };
	g.r.backend?.device?.destroy?.();
	g.r.onDeviceLost?.({ api: 'WebGPU', message: 'simulated', reason: 'unknown' });
	for (let i = 0; i < 600 && (live || busy); i++) await nextFrame();
	return { state: get(cinematicState) };
}

/** e2e: how long the next starts wait for their first picture, and a fault put back @param {number} ms @param {'' | 'unsized' | 'dead'} [fault] */
export function firstPictureForTest(ms, fault = '') {
	firstMs = ms || FIRST_PICTURE_MS;
	testFault = fault;
}

/** e2e (G30): the next start's WebGPU instance is dropped mid-start (popErrorScope and onSubmittedWorkDone
 * reject the way Chromium's do), so the suite drives the real fallback path through three's own calls */
export function dropInstanceOnNextStartForTest() {
	dropOnNextStart = true;
}

/** e2e: the next program prepared beside the drawing is a wrong one; what came of it */
export function breakNextPreparationForTest() {
	breakNext = true;
	plain = false;
}
export const preparesNothing = () => plain;

/** e2e: the card never answers the next start's programs (or one every `everyMs`); what the start's time limit and the off switch make of it */
export function neverAnswerNextStartForTest(everyMs = Infinity) {
	muteNextStart = everyMs;
}

/** e2e: how long the next starts wait without an answer of the card (0 = as shipped) @param {number} ms */
export function startLimitForTest(ms) {
	startMs = ms || START_MS;
}

/** e2e: a compile failure, simulated (what D3D11 / FXC reports) */
export async function failCompileForTest() {
	if (!live) return { error: 'not on' };
	await fail(NO_COMPILE);
	return { state: get(cinematicState) };
}

/** e2e / debug: the live view's parts (renderer, pipeline, scene, camera) for bisecting a wrong image */
/** e2e (106 S3): one step of the dynamic drop, as if the frames had stayed over budget */
export async function stepDownForTest() {
	if (!live?.built || live.built.plan.steps <= 0) return false;
	live.drops++;
	await rebuild();
	return true;
}

export function cinematicLiveForTest() {
	return live;
}

/** units: a hand-made view in the place of the one `enterCinematic` makes @param {any} g */
export function setLiveForTest(g) {
	live = g;
}
