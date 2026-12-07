// joiner-avatar-precompile: link a joining peer's avatar and lock-highlight programs before the
// frame that first draws them. A lazy module of its own, loaded when a peer's avatar is built
// (AvatarRig), so a page that never joins a session carries none of it at boot.
import * as THREE from 'three';

/** a fresh task, so each step of a warm runs between frames and never inside one */
const nextTask = () => new Promise((r) => setTimeout(r, 0));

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
 * of one frame for a new peer's avatar at CPU x4. Here each renderable is compiled in a task of
 * its own, against the main pass's render target and the scene's lights, then each program's first
 * use runs in a task of its own once the driver says it is linked (KHR_parallel_shader_compile:
 * the link runs off the main thread meanwhile; without it the wait is still one program per task,
 * between frames). `object` need not be in the scene, and need not be visible.
 * @param {any} renderer a WebGLRenderer (anything without `compile` resolves at once)
 * @param {any} object
 * @param {any} camera
 * @param {any} scene the scene it will be drawn in (lights, fog, environment; and its next frame
 *   says which target the main pass draws into)
 * @param {{ timeoutMs?: number, variants?: Array<{ apply: () => void, undo: () => void }> }} [opts]
 *   `timeoutMs`: the whole warm gives up after this (default 4000). `variants`: other states the
 *   object is drawn in (a near avatar fades: transparent, a program of its own); each is applied,
 *   compiled and undone inside one task, so no frame ever sees it
 * @returns {Promise<{ programs: number, ready: boolean, how: string }>}
 */
export async function warmPrograms(renderer, object, camera, scene, opts = {}) {
	if (!renderer?.compile || !renderer.properties || !object || !camera || !scene) return { programs: 0, ready: false, how: 'none' };
	const t0 = performance.now();
	const deadline = t0 + (opts.timeoutMs ?? 4000);
	// joiner-avatar-delay: when each stage ended, how many tasks it took, the longest wait for one (debug)
	const trace = { t0: Math.round(t0), target: 0, compiled: 0, linked: 0, used: 0, tasks: 0, maxWait: 0 };
	const step = async (/** @type {() => Promise<any>} */ f) => {
		const a = performance.now();
		await f();
		trace.tasks++;
		trace.maxWait = Math.max(trace.maxWait, Math.round(performance.now() - a));
	};
	const left = () => Math.max(0, deadline - performance.now());
	const parallel = !!renderer.extensions?.get?.('KHR_parallel_shader_compile');
	let target = await nextSceneTarget(scene, Math.min(1000, left()));
	trace.target = Math.round(performance.now() - t0);
	/** @type {any[]} */
	const parts = [];
	object.traverse((/** @type {any} */ o) => {
		if ((o.isMesh || o.isSprite || o.isLine || o.isPoints) && o.material) parts.push(o);
	});
	for (const part of parts) {
		await step(nextTask);
		if (renderer.getContext?.().isContextLost?.()) return { programs: 0, ready: false, how: 'lost' };
		const prev = renderer.getRenderTarget();
		if (target === undefined) target = prev;
		try {
			if (target !== prev) renderer.setRenderTarget(target);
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
	while (parallel && left() > 0 && [...programs].some((p) => !p.isReady?.())) await step(() => new Promise((r) => setTimeout(r, 16)));
	trace.linked = Math.round(performance.now() - t0);
	let ready = true;
	for (const p of programs) {
		if (parallel && !p.isReady?.()) {
			ready = false;
			continue; // still linking: its first draw waits, as it would have
		}
		await step(nextTask);
		p.getUniforms?.(); // the first use: the info-log read and uniform lookup, out of the frame
	}
	trace.used = Math.round(performance.now() - t0);
	return { programs: programs.size, ready, how: parallel ? 'parallel' : 'spread', parts: parts.length, trace };
}

/** the lock stand-in, compiled once per page; kept referenced (a disposed material releases its program) @type {any} */
let lockStand = null;

/**
 * Warm a peer avatar as it is drawn: plain, and faded (a peer near the camera is drawn transparent,
 * programs of their own). The fade is applied and undone inside one compile task; undone only if
 * this warm set it. The first peer avatar of the page also warms the lock highlight, after its own
 * warm (a peer who can draw an avatar can take an object).
 * @param {any} renderer @param {any} object @param {any} camera @param {any} scene
 * @param {(roots: any[], alpha: number) => void} fade the app's avatar fade (nearAvatars.fadeAvatar)
 */
export async function warmAvatar(renderer, object, camera, scene, fade) {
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
	const res = await warmPrograms(renderer, object, camera, scene, { timeoutMs: 3000, variants: [faded] });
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
