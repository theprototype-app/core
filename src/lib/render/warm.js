// joiner-avatar-precompile: link a joining peer's avatar and lock-highlight programs before the
// frame that first draws them. A lazy module of its own, loaded when a peer's avatar is built
// (AvatarRig), so a page that never joins a session carries none of it at boot.
import * as THREE from 'three';

import { yieldToEventLoop } from '$lib/sceneLoader';

// joiner-avatar-delay: every step of a warm yields with the drainer's own yield (scheduler.yield /
// a MessageChannel task), not setTimeout. While a late joiner's scene lands, the drainer yields
// that way every slice and its continuations go first, so a warm stepping on timers waited behind
// the whole landing (7-15 s on the 4090, the avatar hidden all that time).
const nextTask = yieldToEventLoop;

/** how long one step of a warm may hold the thread before it yields (the drainer's slice) */
const STEP_MS = 8;

/** `ms` of wall time, spent yielding (not on a timer: see above) */
async function pause(/** @type {number} */ ms) {
	const end = performance.now() + ms;
	do await nextTask();
	while (performance.now() < end);
}

/**
 * joiner-avatar-delay: the main pass's target, last seen. A warm uses it at once instead of waiting
 * for a frame (a landing page draws about one a second); forgotten when it is disposed (a quality
 * change rebuilds the composer), so a warm never re-binds a dead target.
 * @type {{ scene: any, target: any } | null}
 */
let seen = null;
/** @type {Promise<any> | null} */
let watching = null;

/** @param {any} scene @param {any} target */
function remember(scene, target) {
	if (target === undefined) return;
	if (seen?.target === target && seen?.scene === scene) return;
	seen = { scene, target };
	target?.addEventListener?.('dispose', () => {
		if (seen?.target === target) seen = null;
	});
}

/**
 * Note the scene's main-pass target off its next frame, so a warm started later has it without
 * waiting (AvatarRig calls this as a peer's avatar starts loading). Once at a time.
 * @param {any} scene
 */
export function primeTarget(scene) {
	if (seen?.scene !== scene) watchTarget(scene);
}

/** refresh `seen` off the scene's next frame (a warm that used it checks it still holds) @param {any} scene */
function watchTarget(scene) {
	if (watching) return;
	watching = nextSceneTarget(scene, 10000).then((t) => {
		watching = null;
		remember(scene, t);
	});
}

/**
 * The render target the scene's main pass draws into, read off the scene's next real render (no
 * override material: the outline / AO / depth passes set one). A program's key holds the tone
 * mapping and output colour space, which three takes from the CURRENT target (null = the screen;
 * the composer's scene pass draws into a buffer), so a compile against the wrong one links a
 * program no frame ever uses. Resolves `undefined` when no frame comes within `waitMs`.
 * @param {any} scene @param {number} waitMs
 * @returns {Promise<any>}
 */
export function nextSceneTarget(scene, waitMs) {
	return new Promise((resolve) => {
		let done = false;
		const own = Object.prototype.hasOwnProperty.call(scene, 'onBeforeRender');
		const orig = scene.onBeforeRender;
		const finish = (/** @type {any} */ target) => {
			if (done) return;
			done = true;
			clearTimeout(timer);
			if (scene.onBeforeRender === hook) {
				if (own) scene.onBeforeRender = orig;
				else delete scene.onBeforeRender;
			}
			resolve(target);
		};
		/** @this {any} @param {any[]} args */
		const hook = function (...args) {
			if (!done && !args[1]?.overrideMaterial) finish(args[3] ?? null);
			return orig?.apply(this, args);
		};
		scene.onBeforeRender = hook;
		const timer = setTimeout(() => finish(undefined), waitMs);
	});
}

/**
 * joiner-avatar-precompile: link the programs `object` needs BEFORE its first draw, so the frame
 * that first shows it (a joining peer's avatar, a lock highlight) links nothing. Three links a
 * program on first draw and, at its first use, waits for the link (`getProgramInfoLog`): 60-230 ms
 * of one frame for a new peer's avatar at CPU x4. Here the renderables are compiled between frames,
 * a slice of at most STEP_MS per task, against the main pass's render target and the scene's
 * lights, then each program's first use runs once the driver says it is linked
 * (KHR_parallel_shader_compile: the link runs off the main thread meanwhile). `object` need not be
 * in the scene, and need not be visible.
 *
 * joiner-avatar-delay: `timeoutMs` is WALL time, checked after every wait, so a busy page (a
 * late joiner's scene landing) cuts the warm short instead of stretching it: whatever is not done
 * by then is linked at first draw, as it was before the warm. Never more than that is waited.
 * @param {any} renderer a WebGLRenderer (anything without `compile` resolves at once)
 * @param {any} object
 * @param {any} camera
 * @param {any} scene the scene it will be drawn in (lights, fog, environment; and its frames say
 *   which target the main pass draws into)
 * @param {{ timeoutMs?: number, variants?: Array<{ apply: () => void, undo: () => void }>, around?: (compile: () => void) => void, target?: any }} [opts]
 *   `timeoutMs`: the wall time the whole warm may take (default 1000). `variants`: other states the
 *   object is drawn in (a near avatar fades: transparent, a program of its own); each is applied,
 *   compiled and undone inside one task, so no frame ever sees it. `around`: every compile runs
 *   inside it, synchronously (light-add-freeze: a held light counts only there). `target`: drawn into this, not into the main pass's
 * @returns {Promise<{ programs: number, ready: boolean, how: string, parts?: number, cut?: string, trace?: any }>}
 */
export async function warmPrograms(renderer, object, camera, scene, opts = {}) {
	if (!renderer?.compile || !renderer.properties || !object || !camera || !scene) return { programs: 0, ready: false, how: 'none' };
	const t0 = performance.now();
	const deadline = t0 + (opts.timeoutMs ?? 1000);
	const left = () => deadline - performance.now();
	// when each stage ended (ms after the start), how many tasks it took, the longest wait for one (debug)
	const trace = { t0: Math.round(t0), target: 0, compiled: 0, linked: 0, used: 0, tasks: 0, maxWait: 0 };
	const step = async (/** @type {() => Promise<any>} */ f) => {
		const a = performance.now();
		await f();
		trace.tasks++;
		trace.maxWait = Math.max(trace.maxWait, Math.round(performance.now() - a));
	};
	const parallel = !!renderer.extensions?.get?.('KHR_parallel_shader_compile');
	const how = parallel ? 'parallel' : 'spread';
	/** @type {string | undefined} */
	let cut;
	// the main pass's target: known from an earlier frame, else the next one (within the budget)
	let target = opts.target ?? (seen?.scene === scene ? seen?.target : undefined);
	if (opts.target) trace.target = 0;
	else if (target !== undefined) watchTarget(scene);
	else {
		target = await nextSceneTarget(scene, Math.max(0, Math.min(1000, left() / 2))); // half: the rest compiles
		remember(scene, target);
	}
	trace.target = Math.round(performance.now() - t0);
	/** @type {any[]} */
	const parts = [];
	object.traverse((/** @type {any} */ o) => {
		if ((o.isMesh || o.isSprite || o.isLine || o.isPoints) && o.material) parts.push(o);
	});
	let sliceEnd = 0;
	for (const part of parts) {
		if (performance.now() >= sliceEnd) {
			await step(nextTask);
			if (left() <= 0) {
				cut = 'compile';
				break;
			}
			sliceEnd = performance.now() + STEP_MS;
		}
		if (renderer.getContext?.().isContextLost?.()) return { programs: 0, ready: false, how: 'lost' };
		const prev = renderer.getRenderTarget();
		if (target === undefined) target = prev;
		const compile = () => {
			// the part's own subtree; a child compiled twice is a cache hit the second time
			renderer.compile(part, camera, scene);
			for (const v of opts.variants ?? []) {
				v.apply();
				try {
					renderer.compile(part, camera, scene);
				} finally {
					v.undo();
				}
			}
		};
		try {
			if (target !== prev) renderer.setRenderTarget(target);
			if (opts.around) opts.around(compile);
			else compile();
		} catch {
			// a material three cannot build here draws (and reports) as it always did
		} finally {
			if (renderer.getRenderTarget() !== prev) renderer.setRenderTarget(prev);
		}
	}
	trace.compiled = Math.round(performance.now() - t0);
	/** @type {Set<any>} */
	const programs = new Set();
	for (const part of parts) {
		for (const m of Array.isArray(part.material) ? part.material : [part.material]) {
			const mp = m && renderer.properties.get(m);
			// every variant compiled for it (three keeps them per material), not only the last
			for (const p of mp?.programs?.values?.() ?? [mp?.currentProgram]) if (p) programs.add(p);
		}
	}
	// wait for the driver's link (parallel compile) without blocking on it
	while (!cut && parallel && left() > 0 && [...programs].some((p) => !p.isReady?.())) await step(() => pause(Math.min(16, Math.max(0, left()))));
	trace.linked = Math.round(performance.now() - t0);
	let ready = !cut;
	sliceEnd = 0;
	for (const p of programs) {
		if (parallel && !p.isReady?.()) {
			ready = false;
			continue; // still linking: its first draw waits, as it would have
		}
		if (performance.now() >= sliceEnd) {
			await step(nextTask);
			if (left() <= 0) {
				cut ??= 'use';
				ready = false;
				break;
			}
			sliceEnd = performance.now() + STEP_MS;
		}
		p.getUniforms?.(); // the first use: the info-log read and uniform lookup, out of the frame
	}
	trace.used = Math.round(performance.now() - t0);
	return { programs: programs.size, ready, how, parts: parts.length, ...(cut ? { cut } : {}), trace };
}

/**
 * joiner-avatar-delay: how long a peer's avatar may stay hidden for its warm (wall time). The 4090
 * late-joiner run drew the avatar 1.9-2.2 s after approval without a warm; this keeps it within
 * half a second of that however busy the page is.
 */
export const AVATAR_WARM_MS = 400;

/** the lock stand-in, compiled once per page; kept referenced (a disposed material releases its program) @type {any} */
let lockStand = null;

/**
 * Warm a peer avatar as it is drawn: plain, and faded (a peer near the camera is drawn transparent,
 * programs of their own). The fade is applied and undone inside one compile task; undone only if
 * this warm set it. The first peer avatar of the page also warms the lock highlight, after its own
 * warm (a peer who can draw an avatar can take an object).
 * @param {any} renderer @param {any} object @param {any} camera @param {any} scene
 * @param {(roots: any[], alpha: number) => void} fade the app's avatar fade (nearAvatars.fadeAvatar)
 * @param {number} [since] when the avatar started waiting (performance.now): the module's own load
 *   counts against AVATAR_WARM_MS too
 */
export async function warmAvatar(renderer, object, camera, scene, fade, since = performance.now()) {
	let mine = false;
	const faded = {
		apply() {
			mine = true;
			object.traverse((/** @type {any} */ x) => {
				if (x.material?.userData?.__fadeBase) mine = false;
			});
			if (mine) fade([object], 0.5);
		},
		undo() {
			if (mine) fade([object], 1);
		}
	};
	const res = await warmPrograms(renderer, object, camera, scene, { timeoutMs: Math.max(0, AVATAR_WARM_MS - (performance.now() - since)), variants: [faded] });
	if (!lockStand) warmLockStand(renderer, camera, scene).catch(() => {});
	return res;
}

/**
 * Warm the lock highlight (LockHighlights: a box helper + the holder's avatar sprite) with a
 * stand-in pair, once per page. A program is keyed by the material's flags, not the material, so a
 * sprite with the holder avatar's flags (a sRGB map, no size attenuation, transparent) links the
 * program the real one uses; tests/unit/warmPrograms.test.js holds the flags in step with
 * LockHighlights.svelte.
 * @param {any} renderer @param {any} camera @param {any} scene
 */
export async function warmLockStand(renderer, camera, scene) {
	const tex = new THREE.CanvasTexture(document.createElement('canvas'));
	tex.colorSpace = THREE.SRGBColorSpace;
	const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, depthWrite: false, sizeAttenuation: false, transparent: true }));
	sprite.renderOrder = 999;
	lockStand = new THREE.Group();
	lockStand.add(new THREE.Box3Helper(new THREE.Box3(new THREE.Vector3(), new THREE.Vector3(1, 1, 1))), sprite);
	return warmPrograms(renderer, lockStand, camera, scene);
}
