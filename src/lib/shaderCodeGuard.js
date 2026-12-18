// 73 AI3 — THE GPU-HANG GUARD around your own GLSL, in the order a shader meets them:
// shaderCode's static gate, then here (1) the block list, (2) the worker probe, (3) a
// time-boxed first frame, (4) auto-off on context loss. It decides for THIS DEVICE only: a
// verdict never touches the document or the wire, because a machine that cannot draw a
// shader says nothing about the peer who can.
//
// THE JOURNAL is what makes a crash count. A hash is written down BEFORE a GPU can run it
// and struck off once it has finished; one still there at the next boot took the tab or the
// GPU process down with it, and goes on the block list. localStorage, because it has to
// survive exactly the moment nothing else runs.
import * as THREE from 'three';
import { writable, get } from 'svelte/store';
import { safeStorage } from './safeStorage';
import { contextLost, globalRenderer } from '../stores/sceneStore.js';
import { compileAsync as seamCompileAsync } from './render/compile.js'; // 101 F3 / L1a: off-frame compiles go through the seam
import { createRenderTarget, readPixels } from './render/renderTargets.js';
import { scanShaderUniforms, normalizeShaderCode, shaderCodeHash, makeCompilePacer } from './shaderCode.js';

const BLOCK_KEY = 'shaderCodeBlocked';
const JOURNAL_KEY = 'shaderCodeJournal';
/** A worker that never starts proves nothing about the shader: it goes on to the first-frame box. */
const PROBE_BOOT_MS = 20000;
/** Compile + link + draw, from the moment the worker holds the text. Past this it is terminated. */
const PROBE_TIMEOUT_MS = 8000;
/** One 64x64 draw. Past this a full-screen frame would be hundreds of times worse. */
const PROBE_DRAW_MS = 1000;
/** From the first draw to the GPU reporting it finished, the program link included. */
let firstFrameMs = 6000;
/** Test seam: pretend the GPU never finishes. */
let fenceStuck = false;

/** @param {string} key @param {any} fallback @returns {any} */
function readJson(key, fallback) {
	try {
		return JSON.parse(safeStorage.getItem(key) ?? '') ?? fallback;
	} catch {
		return fallback;
	}
}

/** hash -> why this device will not run it. @type {import('svelte/store').Writable<Record<string, string>>} */
export const shaderCodeBlocked = writable({});

/** After a context loss with custom GLSL about, it all stays off in this tab until asked. @type {import('svelte/store').Writable<string>} */
export const shaderCodeSuspended = writable('');

/** hash -> the probe's answer, kept so a scene poke never re-probes. @type {Map<string, Promise<any>>} */
const verdicts = new Map();
/** Hashes a GPU has running or about to, for the context-loss rule. @type {Set<string>} */
const active = new Set();

/** @type {(reason: string, hash?: string) => void} */
let onSuspended = () => {};

function saveBlocks() {
	safeStorage.setItem(BLOCK_KEY, JSON.stringify(get(shaderCodeBlocked)));
}

/** @param {string} hash @param {string} reason */
export function blockShaderCode(hash, reason) {
	shaderCodeBlocked.update((all) => ({ ...all, [hash]: reason }));
	saveBlocks();
}

/** @param {string} hash */
function journalAdd(hash) {
	const list = readJson(JOURNAL_KEY, []);
	if (!list.includes(hash)) safeStorage.setItem(JOURNAL_KEY, JSON.stringify([...list, hash]));
}

/** @param {string} hash */
function journalStrike(hash) {
	const list = readJson(JOURNAL_KEY, []);
	if (list.includes(hash)) safeStorage.setItem(JOURNAL_KEY, JSON.stringify(list.filter((/** @type {string} */ h) => h !== hash)));
}

let started = false;

/**
 * Read the block list, settle the last session's journal, and start watching for context
 * loss. `suspended` is how shaderGraph hears it has materials to take back (all code, or the one `hash`).
 * @param {(reason: string, hash?: string) => void} suspended
 */
export function startShaderCodeGuard(suspended) {
	onSuspended = suspended;
	if (started) return;
	started = true;
	const blocked = readJson(BLOCK_KEY, {});
	const crashed = readJson(JOURNAL_KEY, []);
	for (const hash of crashed) blocked[hash] = 'The last session ended while this shader was starting, so it stays off on this device.';
	shaderCodeBlocked.set(blocked);
	if (crashed.length) {
		saveBlocks();
		safeStorage.setItem(JOURNAL_KEY, '[]');
	}
	contextLost.subscribe((lost) => {
		if (lost && active.size) noteContextLoss();
	});
}

function noteContextLoss() {
	const reason = 'The graphics context was lost while custom GLSL was running, so custom GLSL is off in this tab.';
	for (const hash of active) {
		blockShaderCode(hash, reason);
		journalStrike(hash);
	}
	active.clear();
	shaderCodeSuspended.set(reason);
	onSuspended(reason);
}

/** Why this device will not run this code, or '' @param {string} hash */
export function shaderCodeRefusal(hash) {
	return get(shaderCodeBlocked)[hash] || get(shaderCodeSuspended) || '';
}

/** The panel's Try again: the author asked, so every verdict starts over. @param {string} [hash] */
export function retryShaderCode(hash) {
	shaderCodeSuspended.set('');
	if (hash) {
		for (const key of verdicts.keys()) if (key.startsWith(hash + '|')) verdicts.delete(key);
		journalStrike(hash);
		shaderCodeBlocked.update((all) => {
			const next = { ...all };
			delete next[hash];
			return next;
		});
		saveBlocks();
	}
}

/** Test seam: the worker constructor. */
const realProbeWorker = () => new Worker(new URL('./shaderCodeProbe.worker.js', import.meta.url), { type: 'module' });
let makeProbeWorker = realProbeWorker;

let probeSeq = 0;
/** how many probes this tab has started (73 AI9's "not even the worker test" check) */
let probeRuns = 0;

/** @param {any} code @param {string} hash @returns {Promise<any>} */
function runProbe(code, hash) {
	return new Promise((resolve) => {
		/** @type {Worker} */
		let worker;
		try {
			worker = makeProbeWorker();
		} catch {
			resolve({ status: 'unavailable' });
			return;
		}
		const id = ++probeSeq;
		probeRuns++;
		active.add(hash);
		journalAdd(hash);
		const finish = (/** @type {any} */ verdict) => {
			clearTimeout(timer);
			worker.terminate();
			active.delete(hash);
			journalStrike(hash);
			resolve(verdict);
		};
		let phase = 'boot';
		let timer = setTimeout(() => finish({ status: 'unavailable', phase }), PROBE_BOOT_MS);
		worker.onmessage = (event) => {
			if (event.data?.id !== id) return;
			if (!event.data.phase) return finish(event.data);
			phase = event.data.phase;
			// the clock is the GPU's from here: the boot was the module loader's
			if (phase === 'compile') {
				clearTimeout(timer);
				timer = setTimeout(() => finish({ status: 'timeout', phase }), PROBE_TIMEOUT_MS);
			}
		};
		// the worker failing to START proves nothing about the shader
		worker.onerror = () => finish({ status: 'unavailable' });
		// the document's own field values: the test draws what the scene would
		worker.postMessage({ id, vertex: code.vertex, fragment: code.fragment, uniforms: probeUniforms(code) });
	});
}

/**
 * Test the code in the worker. Answers once per hash per session; `unavailable` (no WebGL2
 * in workers on this browser) lets the code through to the first-frame box, which still holds.
 * @param {any} code @returns {Promise<{ok: boolean, errors: string[], status: string, drawMs?: number, phase?: string}>}
 */
export function probeShaderCode(code) {
	const hash = shaderCodeHash(code);
	const normal = normalizeShaderCode(code);
	// the test draws with the document's field values, so its answer is about the code AND them
	const key = hash + '|' + JSON.stringify(probeUniforms(normal));
	let verdict = verdicts.get(key);
	if (!verdict) {
		verdict = runProbe(normal, hash).then((v) => {
			const answer = probeAnswer(v);
			// a hang or a lost context says something about this device and this code whatever the
			// values: written down like a crash, so the next session does not run it again. Slow is
			// about these values, and stays this session's.
			if (answer.status === 'lost' || answer.status === 'timeout') blockShaderCode(hash, answer.errors[0]);
			return answer;
		});
		verdicts.set(key, verdict);
	}
	return verdict;
}

/** The field values the test draws with. @param {any} code normalized */
function probeUniforms(code) {
	return scanShaderUniforms(code.vertex, code.fragment).uniforms.map(({ name, type }) => ({ name, type, value: codeUniformValue(code.uniforms?.[name], type) }));
}

/** @param {any} v the worker's report @returns {{ok: boolean, errors: string[], status: string, drawMs?: number, phase?: string}} */
function probeAnswer(v) {
	if (v.status === 'ok' && v.drawMs > PROBE_DRAW_MS)
		return { ok: false, status: 'slow', drawMs: v.drawMs, errors: ['This shader took ' + Math.round(v.drawMs) + ' ms to draw a 64x64 test frame, so it stays off on this device.'] };
	if (v.status === 'ok' || v.status === 'unavailable') return { ok: true, status: v.status, drawMs: v.drawMs, errors: [] };
	if (v.status === 'error') return { ok: false, status: 'error', errors: v.errors?.length ? v.errors : ['The shader did not compile.'] };
	if (v.status === 'lost') return { ok: false, status: 'lost', errors: ['This shader lost the test graphics context, so it stays off on this device.'] };
	return { ok: false, status: 'timeout', phase: v.phase, errors: ['This shader did not finish its test draw in ' + PROBE_TIMEOUT_MS / 1000 + ' s (' + v.phase + '), so it stays off on this device.'] };
}

/**
 * The material. `userData.shaderUniforms` is the same record the graph path writes, so the
 * shared clock, Set Shader Uniform and live field writes all reach it with no new code.
 * @param {any} code @param {string} hash @returns {any}
 */
export function makeCodeMaterial(code, hash) {
	const { vertex, fragment, uniforms: authored } = normalizeShaderCode(code);
	/** @type {Record<string, {value: any}>} */
	const uniforms = {};
	for (const { name, type } of scanShaderUniforms(vertex, fragment).uniforms) uniforms[name] = { value: codeUniformValue(authored[name], type) };
	if (/\buniform\s+(?:\w+\s+)?float\s+uShaderTime\b/.test(vertex + '\n' + fragment)) uniforms.uShaderTime = { value: 0 };
	const material = new THREE.ShaderMaterial({ vertexShader: vertex, fragmentShader: fragment, uniforms });
	material.userData.shaderUniforms = uniforms;
	material.userData.shaderCodeHash = hash;
	return material;
}

/** A field's value as the GLSL type wants it. Numbers and arrays only: three's setters take them. @param {any} value @param {string} type */
export function codeUniformValue(value, type) {
	const size = { float: 1, vec2: 2, vec3: 3, vec4: 4 }[type] ?? 1;
	if (size === 1) return Number.isFinite(Number(value)) ? Number(value) : 0;
	const given = Array.isArray(value) ? value : [];
	return Array.from({ length: size }, (_, i) => (Number.isFinite(Number(given[i])) ? Number(given[i]) : 1));
}

/**
 * THE TIME-BOXED FIRST FRAME. three links the program inside the first draw, on the scene's
 * own context, so the box starts there: `material.onBeforeRender` notes the moment and a
 * microtask (the render is synchronous, so that is just after it) drops a fence. Polled on a
 * timer rather than rAF, which an immersive session does not run. Time in a hidden tab does
 * not count: a timer that is not being serviced says nothing about the GPU.
 * @param {any} material @param {string} hash @param {(reason: string) => void} onFail
 */
export function watchFirstFrame(material, hash, onFail) {
	// from the install, not the first draw: a context lost in between still has to find it
	active.add(hash);
	const previous = material.onBeforeRender;
	material.onBeforeRender = function (/** @type {any[]} */ ...args) {
		previous?.apply(this, args);
		material.onBeforeRender = previous;
		journalAdd(hash);
		const began = performance.now();
		queueMicrotask(() => watchFence(material, hash, began, onFail));
	};
}

/** @param {any} material @param {string} hash @param {number} began @param {(reason: string) => void} onFail */
function watchFence(material, hash, began, onFail) {
	const renderer = /** @type {any} */ (get(globalRenderer));
	const gl = renderer?.getContext?.();
	const sync = gl?.fenceSync?.(gl.SYNC_GPU_COMMANDS_COMPLETE, 0) ?? null;
	gl?.flush?.();
	let hiddenFor = 0;
	let lastTick = performance.now();
	const settle = (/** @type {string} */ reason) => {
		if (sync) gl.deleteSync(sync);
		journalStrike(hash);
		if (reason) {
			active.delete(hash);
			blockShaderCode(hash, reason);
			onFail(reason);
		}
	};
	const poll = () => {
		if (material.userData.shaderCodeDisposed) return settle('');
		if (gl?.isContextLost?.()) return; // noteContextLoss owns this one
		const now = performance.now();
		if (typeof document !== 'undefined' && document.hidden) hiddenFor += now - lastTick;
		lastTick = now;
		const program = renderer?.properties?.get?.(material)?.currentProgram;
		if (program?.diagnostics && program.diagnostics.runnable === false) {
			const log = [program.diagnostics.vertexShader?.log, program.diagnostics.fragmentShader?.log, program.diagnostics.programLog].filter(Boolean).join(' ').trim();
			return settle('This shader did not compile on this device. ' + log.slice(0, 400));
		}
		const done = !fenceStuck && (!sync || gl.getSyncParameter(sync, gl.SYNC_STATUS) === gl.SIGNALED);
		if (done) {
			// stays in `active`: a context lost later is still this shader's business
			material.userData.shaderCodeFirstFrameMs = now - began;
			return settle('');
		}
		if (now - began - hiddenFor > firstFrameMs) return settle('This shader took more than ' + firstFrameMs / 1000 + ' s to draw its first frame, so it stays off on this device.');
		setTimeout(poll, 40);
	};
	poll();
}

/**
 * bake-slot-shader: one more draw of code this device already runs (a bake into a render target), under the same
 * rules as its first frame. A hash on the block list does not draw. The journal holds the hash for the whole draw,
 * so a session that ends inside it blocks the code at the next boot; a program the driver refuses, or a draw past
 * the first-frame box, puts the hash on the block list. `draw` must have finished on the GPU when it returns (a
 * pixel read waits for it). Returns '' or why the draw does not count.
 * `opts.warm` compiles the draw's program first (inside the journal, outside the clock), so the box times the draw
 * and not a first compile. `opts.variant`: `material` is a variant of the code (the bake's UV-space vertex stage),
 * so a program the driver refuses says no to this draw only; the code itself stays on.
 * A hash this puts on the block list is handed to the live materials at once (onSuspended with the hash).
 * @param {any} material the material `draw` renders @param {string} hash @param {() => void} draw
 * @param {{warm?: () => void, variant?: boolean}} [opts]
 * @returns {string}
 */
export function guardedCodeDraw(material, hash, draw, opts = {}) {
	const refused = shaderCodeRefusal(hash);
	if (refused) return refused;
	const had = active.has(hash);
	active.add(hash);
	journalAdd(hash);
	let began = performance.now();
	let reason = '';
	let compileFailed = false;
	try {
		if (opts.warm) {
			opts.warm();
			began = performance.now();
		}
		draw();
		const renderer = /** @type {any} */ (get(globalRenderer));
		const program = renderer?.properties?.get?.(material)?.currentProgram;
		if (program?.diagnostics && program.diagnostics.runnable === false) {
			const log = [program.diagnostics.vertexShader?.log, program.diagnostics.fragmentShader?.log, program.diagnostics.programLog].filter(Boolean).join(' ').trim();
			reason = 'This shader did not compile on this device. ' + log.slice(0, 400);
			compileFailed = true;
		} else if (fenceStuck || performance.now() - began > firstFrameMs) reason = 'This shader took more than ' + firstFrameMs / 1000 + ' s to draw, so it stays off on this device.';
	} finally {
		journalStrike(hash);
		if (!had) active.delete(hash);
	}
	if (compileFailed && opts.variant) return 'This shader could not be drawn for baking on this device. ' + reason.slice('This shader did not compile on this device. '.length);
	if (reason) {
		blockShaderCode(hash, reason);
		onSuspended(reason, hash);
	}
	return reason;
}

/** A material left the scene: nothing about it is ours to answer for any more. @param {any} material @param {boolean} [stillUsed] another object still runs this hash */
export function forgetCodeMaterial(material, stillUsed = false) {
	const hash = material?.userData?.shaderCodeHash;
	if (!hash) return;
	material.userData.shaderCodeDisposed = true;
	if (!stillUsed) active.delete(hash);
}

/** Test seams: the e2e suite cannot hang a real GPU on demand. */
export const shaderCodeGuardForTest = {
	setFirstFrameMs: (/** @type {number} */ ms) => void (firstFrameMs = ms),
	setFenceStuck: (/** @type {boolean} */ on) => void (fenceStuck = on),
	setMakeProbeWorker: (/** @type {() => any} */ fn) => void (makeProbeWorker = fn),
	resetMakeProbeWorker: () => void (makeProbeWorker = realProbeWorker),
	noteContextLoss,
	forgetVerdicts: () => verdicts.clear(),
	probeRuns: () => probeRuns,
	activeHashes: () => [...active]
};

// ---- 108 M2: THE SANDBOX — a driver compile on a sample sphere, before anything is kept ----------
//
// A graph or code an app writes is compiled HERE first, on the scene's own renderer but in a scene of
// its own (one sphere, a fixed light rig, a plain background), and only a runnable program is written
// to the document, so a refused one never reaches the wire and every peer keeps what it had. The
// compile is TIME-BOXED: `compileAsync` hands the program to the driver and polls
// KHR_parallel_shader_compile's completion flag, so a driver that takes for ever stalls nothing here
// and the box answers `timeout`. A context lost while it waits answers `lost`. Nothing is written in
// either case, so the old graph simply stays. The PICTURE is the same sandbox drawn into a render
// target of its own and read back: it holds the sphere and nothing else of the scene or the tab.

/** the time box on one sandbox compile */
export const SANDBOX_COMPILE_MS = 8000;
/** the picture's side: default, least and most */
export const PREVIEW_SIZE = 256;
export const PREVIEW_MIN = 64;
export const PREVIEW_MAX = 512;
/** the sandbox's backdrop */
const PREVIEW_BACKGROUND = 0x2b2f36;

/** @type {{scene: any, camera: any, sphere: any} | null} */
let sandbox = null;
function sandboxScene() {
	if (sandbox) return sandbox;
	const scene = new THREE.Scene();
	const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 20);
	camera.position.set(0, 0.35, 4.2);
	camera.lookAt(0, 0, 0);
	const sphere = new THREE.Mesh(new THREE.SphereGeometry(1, 64, 32), new THREE.MeshStandardMaterial());
	sphere.name = 'shader-preview-sphere';
	const key = new THREE.DirectionalLight(0xffffff, 2.4);
	key.position.set(2.5, 3, 4);
	const rim = new THREE.DirectionalLight(0xb8c8ff, 1.2);
	rim.position.set(-3, 1.5, -2.5);
	scene.add(new THREE.HemisphereLight(0xdfe8ff, 0x3a3530, 0.9), key, rim, sphere);
	scene.background = new THREE.Color(PREVIEW_BACKGROUND);
	sandbox = { scene, camera, sphere };
	return sandbox;
}

/** @type {any} */
let neutral = null;
/** the neutral material a graph is previewed on when it drives no object of its own (shared, never disposed: a graph
 * compiles a CLONE of it) */
export function previewBaseMaterial() {
	return (neutral ??= new THREE.MeshStandardMaterial({ color: 0xd8d8d8, roughness: 0.45, metalness: 0 }));
}

/** @type {null | ((material: any) => Promise<any>)} test seam: the verdict without a GPU */
let sandboxOverride = null;
/** test seams: a driver that never finishes, and the box's length */
let sandboxStuck = false;
let sandboxMs = SANDBOX_COMPILE_MS;

/** 108 M2: the driver compiles each app may cause, one sliding minute per app (APP_COMPILES_PER_MINUTE) */
const appPacer = makeCompilePacer();
/** take one compile for `app` @param {string} app @returns {{ok: true} | {ok: false, retryInS: number}} */
export function takeAppCompile(app) {
	return appPacer.take(app, Date.now());
}

/** is there a renderer to test on (or a test verdict)? */
export function sandboxAvailable() {
	const renderer = /** @type {any} */ (get(globalRenderer));
	return !!sandboxOverride || (renderer?.isWebGLRenderer === true && typeof renderer.compileAsync === 'function');
}

/**
 * Compile `material` on the sample sphere, time-boxed.
 * @param {any} material @param {{timeoutMs?: number}} [opts]
 * @returns {Promise<{status: 'ok'|'error'|'timeout'|'lost'|'unavailable', errors: string[]}>}
 */
export async function sandboxCompile(material, opts = {}) {
	if (sandboxOverride) return sandboxOverride(material);
	const renderer = /** @type {any} */ (get(globalRenderer));
	const gl = renderer?.getContext?.();
	// a WebGL renderer: only its programs carry the driver's verdict (diagnostics) this check reads
	if (!renderer?.compileAsync || !gl || renderer.isWebGLRenderer !== true) return { status: 'unavailable', errors: ['the 3D view is not ready, so the shader cannot be tested'] };
	if (gl.isContextLost?.() || get(contextLost)) return { status: 'lost', errors: ['the graphics context is lost, so nothing was tested or changed'] };
	const { scene, camera, sphere } = sandboxScene();
	const previous = sphere.material;
	sphere.material = material;
	/** @type {any} */
	let timer = null;
	/** @type {() => void} */
	let unsubscribe = () => {};
	try {
		const outcome = await Promise.race([
			(sandboxStuck ? new Promise(() => {}) : seamCompileAsync(renderer, scene, camera)).then(
				() => 'ready',
				() => 'error'
			),
			new Promise((resolve) => (timer = setTimeout(() => resolve('timeout'), opts.timeoutMs ?? sandboxMs))),
			new Promise((resolve) => {
				let first = true;
				unsubscribe = contextLost.subscribe((lost) => {
					if (first) return void (first = false);
					if (lost) resolve('lost');
				});
			})
		]);
		if (outcome === 'lost' || gl.isContextLost?.()) return { status: 'lost', errors: ['the graphics context was lost during the test, so nothing was changed'] };
		if (outcome === 'timeout') return { status: 'timeout', errors: ['the graphics driver did not finish compiling this shader in ' + (opts.timeoutMs ?? sandboxMs) / 1000 + ' s, so nothing was changed'] };
		const program = renderer.properties?.get?.(material)?.currentProgram;
		program?.getUniforms?.(); // what makes three run its check and fill the diagnostics
		const d = program?.diagnostics;
		if (outcome === 'error' || (d && d.runnable === false))
			return { status: 'error', errors: [String(d?.fragmentShader?.log || d?.vertexShader?.log || d?.programLog || 'the GPU refused this shader').replace(/\u0000/g, '').trim().slice(0, 600)] };
		return { status: 'ok', errors: [] };
	} catch (e) {
		return { status: 'error', errors: [String(/** @type {any} */ (e)?.message ?? e).slice(0, 300)] };
	} finally {
		clearTimeout(timer);
		unsubscribe();
		sphere.material = previous;
	}
}

/**
 * The picture: the sandbox compile, then one draw into a render target of its own, read back as a PNG.
 * Drawn at twice the size and scaled down, which is the antialiasing.
 * @param {any} material @param {{size?: number}} [opts]
 * @returns {Promise<{status: string, errors: string[], dataUrl?: string, size?: number}>}
 */
export async function sandboxPicture(material, opts = {}) {
	const size = Math.round(Math.max(PREVIEW_MIN, Math.min(PREVIEW_MAX, Number(opts.size) || PREVIEW_SIZE)));
	const verdict = await sandboxCompile(material);
	if (verdict.status !== 'ok') return verdict;
	if (sandboxOverride) return { ...verdict, size, dataUrl: 'data:image/png;base64,' };
	const renderer = /** @type {any} */ (get(globalRenderer));
	if (renderer?.xr?.isPresenting) return { status: 'unavailable', errors: ['no preview picture while the person is in a headset'] };
	if (typeof document === 'undefined') return { status: 'unavailable', errors: ['no page to draw the picture on'] };
	const { scene, camera, sphere } = sandboxScene();
	const side = size * 2;
	const target = createRenderTarget(side, side);
	target.texture.colorSpace = THREE.SRGBColorSpace;
	const previousTarget = renderer.getRenderTarget();
	const previousClear = renderer.getClearColor(new THREE.Color());
	const previousAlpha = renderer.getClearAlpha();
	const previousAutoClear = renderer.autoClear;
	const previousMaterial = sphere.material;
	const pixels = new Uint8Array(side * side * 4);
	/** @type {Promise<any> | null} */
	let read = null;
	try {
		sphere.material = material;
		renderer.autoClear = true;
		renderer.setRenderTarget(target);
		renderer.setClearColor(PREVIEW_BACKGROUND, 1);
		renderer.clear();
		renderer.render(scene, camera);
		// the seam reads at the call, before the state below is put back; the promise only hands the buffer over
		read = readPixels(renderer, target, 0, 0, side, side, pixels);
	} finally {
		renderer.setRenderTarget(previousTarget);
		renderer.setClearColor(previousClear, previousAlpha);
		renderer.autoClear = previousAutoClear;
		sphere.material = previousMaterial;
		target.dispose();
	}
	await read;
	if (renderer.getContext?.()?.isContextLost?.()) return { status: 'lost', errors: ['the graphics context was lost while drawing the picture'] };
	const big = document.createElement('canvas');
	big.width = big.height = side;
	const image = new ImageData(side, side);
	// a render target reads bottom row first
	for (let y = 0; y < side; y++) image.data.set(pixels.subarray((side - 1 - y) * side * 4, (side - y) * side * 4), y * side * 4);
	big.getContext('2d')?.putImageData(image, 0, 0);
	const out = document.createElement('canvas');
	out.width = out.height = size;
	const ctx = out.getContext('2d');
	if (!ctx) return { status: 'unavailable', errors: ['no 2D canvas to draw the picture on'] };
	ctx.imageSmoothingQuality = 'high';
	ctx.drawImage(big, 0, 0, size, size);
	return { status: 'ok', errors: [], size, dataUrl: out.toDataURL('image/png') };
}

/** Test seams for the sandbox (unit tests have no GPU; e2e can force a verdict). */
export const shaderSandboxForTest = {
	/** @param {null | ((material: any) => Promise<any>)} fn */
	setVerdict: (fn) => void (sandboxOverride = fn),
	/** @param {boolean} on a compile that never finishes (the box or a context loss decides) */
	setStuck: (on) => void (sandboxStuck = on),
	/** @param {number} ms the time box */
	setTimeoutMs: (ms) => void (sandboxMs = ms > 0 ? ms : SANDBOX_COMPILE_MS),
	/** a fresh minute for every app */
	resetPacing: () => appPacer.reset()
};
