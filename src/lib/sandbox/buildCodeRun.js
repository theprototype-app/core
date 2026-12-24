// build_with_code: ONE program in ONE guest of the app's engine (sandbox/engine.js). `runBuildProgram` is what the
// worker does (and what a unit test calls in node); `runBuildCode` is the page's side: a fresh worker per program,
// terminated when it answered or after BUILD_KILL_MS, whatever it does.
//
// WHY A WORKER around the engine: a program that computes 150 000 triangles and a few textures needs seconds, and
// the page's 250 ms per guest call must stand (it is what keeps a runaway script from freezing the page). In a
// worker nothing freezes, so the engine's own deadline is longer THERE only (setWorkerDeadline refuses on a page).
// The program is still inside QuickJS: it never sees the worker's globals (fetch, importScripts, indexedDB), and it
// gets no host function at all (the ops table is empty).
import { BUILD_LIMITS, BUILD_RUN_MS, BUILD_KILL_MS, CODE_FILE, validateBuild, assembleBuild, facingDown, buildGlb, codeError } from './buildCodeCore.js';

/** The engine is in: this worker needs nothing of the browser any more. The program cannot see these names; without them
 * a fault in the engine itself would find no network and no storage either. (A page or node is left alone.) */
function shutWorker() {
	const G = /** @type {any} */ (globalThis);
	if (typeof G.WorkerGlobalScope === 'undefined' || typeof G.document !== 'undefined') return;
	for (const name of ['fetch', 'XMLHttpRequest', 'WebSocket', 'WebSocketStream', 'WebTransport', 'EventSource', 'importScripts', 'indexedDB', 'caches', 'BroadcastChannel', 'Worker', 'SharedWorker', 'navigator', 'cookieStore'])
		for (let o = G; o; o = Object.getPrototypeOf(o))
			if (Object.prototype.hasOwnProperty.call(o, name)) {
				try {
					delete o[name];
				} catch {}
			}
}

/**
 * The bytes of `table[key]` for each key, as COPIES, read off a global the prelude defined (here, not in engine.js: that
 * one is in the page's first load). Only a real ArrayBuffer counts; the sum is capped, so guest code cannot make the
 * host hold more.
 * @param {import('./engine.js').Guest} guest @param {string} table @param {string[]} keys @param {number} maxBytes @returns {Uint8Array[]}
 */
export function readBuffers(guest, table, keys, maxBytes) {
	const vm = guest.vm;
	return guest.run(() => {
		const from = vm.getProp(vm.global, table);
		/** @type {Uint8Array[]} */
		const out = [];
		let sum = 0;
		try {
			for (const key of keys) {
				const h = vm.getProp(from, key);
				try {
					const life = vm.getArrayBuffer(h);
					try {
						sum += life.value.byteLength;
						if (sum > maxBytes) throw new Error('the output is over ' + Math.round(maxBytes / 1048576) + ' MB');
						out.push(life.value.slice());
					} finally {
						life.dispose();
					}
				} finally {
					h.dispose();
				}
			}
		} finally {
			from.dispose();
		}
		return out;
	});
}

/**
 * @param {{code: string, seed?: number, name?: string}} job @param {{runMs?: number, surfaceMs?: number}} [opts]
 * @returns {Promise<any>} `{glb, ...facts}` or `{error, line?, source?, log?}`
 */
export async function runBuildProgram(job, opts = {}) {
	const { loadSandbox, setWorkerDeadline, nestedTooDeep, TOO_DEEP, Guest, MEMORY_LIMIT } = await import('./engine.js');
	const { GUEST_BUILD } = await import('./guestBuild.js');
	const code = String(job.code);
	if (nestedTooDeep(code)) return { error: 'the brackets are nested too deep (' + TOO_DEEP + ')' };
	const rt = await loadSandbox();
	shutWorker();
	setWorkerDeadline(opts.runMs ?? BUILD_RUN_MS);
	const { triangles, vertices, items, texture, textures, pixels } = BUILD_LIMITS;
	const setup = 'globalThis.__seed = ' + ((Number(job.seed) || 1) >>> 0) + '; globalThis.__limits = Object.freeze(' + JSON.stringify({ triangles, vertices, items, texture, textures, pixels }) + ');';
	const guest = new Guest(rt, {}, [setup, GUEST_BUILD]);
	const t0 = performance.now();
	/** @type {any} */
	let log;
	const readLog = () => {
		try {
			const lines = JSON.parse(guest.callRaw('__lines', []) ?? '[]');
			return Array.isArray(lines) && lines.length ? { log: lines.slice(0, 40).map((l) => String(l).slice(0, 300)) } : {};
		} catch {
			return {};
		}
	};
	try {
		/** @type {any} */
		let meta;
		/** @type {Uint8Array[]} */
		let buffers;
		try {
			// on ONE line with the wrapper, so a line number is the program's own
			guest.evalScript('(function () { "use strict"; ' + code + '\n})();', CODE_FILE);
			log = readLog();
			const text = guest.callRaw('__finish', []) ?? '';
			if (text.length > BUILD_LIMITS.meta) return { error: 'the result is too large (use fewer pieces)', ...log };
			meta = JSON.parse(text);
			const keys = Array.isArray(meta?.keys) ? meta.keys.map((/** @type {any} */ _k, /** @type {number} */ i) => 'b' + i) : [];
			if (keys.length > BUILD_LIMITS.items * 5 + 64) return { error: 'over ' + BUILD_LIMITS.items + ' pieces', ...log };
			try {
				buffers = readBuffers(guest, '__buffers', keys, BUILD_LIMITS.bytes);
			} catch (e) {
				if (/** @type {any} */ (e)?.interrupted || /** @type {any} */ (e)?.name === 'SandboxReset' || /MB$/.test(String(/** @type {any} */ (e)?.message))) throw e;
				return { error: 'the result\'s buffers are not usable', ...log };
			}
		} catch (error) {
			const e = /** @type {any} */ (error);
			if (e?.interrupted) {
				let where = '';
				try {
					where = String(guest.callRaw('__where', []) ?? '').replace(/[^\w .,;()]/g, '').slice(0, 120);
				} catch {}
				e.message = 'the program ran longer than ' + (opts.runMs ?? BUILD_RUN_MS) / 1000 + ' s and was stopped' + (where ? ' (' + where + ')' : '') + ': an endless loop, or textures / surfaces too fine' + (/in texture/.test(where) ? ' (tileNoise at the texture\'s own u and v is the fastest noise)' : '');
			}
			// the engine ends when its memory is full (engine.js guestMemory), and when its stack ran over
			else if (/out of memory/i.test(String(e?.message)) || (e?.name === 'SandboxReset' && guest.life.hog !== undefined))
				return { error: 'the program used too much memory (at most about ' + MEMORY_LIMIT / 1048576 + ' MB) and was stopped: fewer or smaller textures, or less kept in lists', ...(log ?? readLog()) };
			// (one built-in at work past the deadline: the engine ended in it, so where it was is not known)
			else if (e?.name === 'SandboxReset' && guest.life.slowAt !== undefined)
				return { error: 'the program ran longer than ' + (opts.runMs ?? BUILD_RUN_MS) / 1000 + ' s and was stopped: one call worked on far too much at once', ...(log ?? {}) };
			else if (e?.name === 'SandboxReset') return { error: 'the program broke the engine and was stopped (calls nested too deep?)', ...(log ?? {}) };
			return { ...codeError(e, code), ...(log ?? readLog()) };
		}
		const runMs = Math.round(performance.now() - t0);
		const build = validateBuild(meta, buffers);
		if ('error' in build) return { ...build, ...log };
		/** @type {string[] | undefined} what the surface helpers did, or could not do */
		let surfaces;
		// three and the solvers come only when a program asks for them
		const marks = build.shade || build.wears.length || build.materials.some((m) => m.relief) || build.items.some((it) => it.drape);
		const surface = marks ? await import('./buildSurfaces.js') : null;
		const end = performance.now() + (opts.surfaceMs ?? surface?.SURFACE_MS ?? 0);
		if (surface) {
			const shaped = surface.shapeSurfaces(build, end);
			if ('error' in shaped) return { ...shaped, ...log };
			surfaces = shaped.notes;
		}
		const down = facingDown(build);
		const made = assembleBuild(build);
		if ('error' in made) return { ...made, ...log };
		if (surface && surfaces) surface.shadeSurfaces(build, made, end, surfaces);
		const glb = await buildGlb(build, made, String(job.name || 'Built object'));
		if (glb.length > BUILD_LIMITS.glb) return { error: 'the result is ' + Math.round(glb.length / 1048576) + ' MB, at most ' + BUILD_LIMITS.glb / 1048576 + ' MB: use smaller textures', ...log };
		return {
			glb,
			triangles: made.triangles,
			vertices: made.vertices,
			meshes: made.meshes.length,
			textures: build.textures.map((t) => t.w + 'x' + t.h),
			bounds: made.bounds,
			loose: made.loose,
			fur: made.meshes.some((/** @type {any} */ m) => m.fur),
			...(down.length ? { facingDown: down } : {}),
			...(surfaces?.length ? { surfaces: surfaces.slice(0, 24) } : {}),
			runMs,
			totalMs: Math.round(performance.now() - t0),
			...log
		};
	} finally {
		guest.dispose();
	}
}

/** test seam (the noiseRun.js shape) */
export let makeWorker = () => new Worker(new URL('./buildCode.worker.js', import.meta.url), { type: 'module' });
/** @param {() => Worker} fn */
export function setBuildWorkerFactory(fn) {
	makeWorker = fn;
}

let running = false;
/** The page's side. One program at a time. @param {{code: string, seed?: number, name?: string}} job @param {{killMs?: number}} [opts] @returns {Promise<any>} */
export function runBuildCode(job, opts = {}) {
	if (running) return Promise.resolve({ error: 'another program is still running: try again in a few seconds', busy: true });
	running = true;
	return new Promise((resolve) => {
		/** @type {Worker} */
		let worker;
		/** @type {ReturnType<typeof setTimeout>} */
		let timer;
		const done = (/** @type {any} */ answer) => {
			clearTimeout(timer);
			worker?.terminate();
			running = false;
			resolve(answer);
		};
		timer = setTimeout(() => done({ error: 'the program took longer than ' + (opts.killMs ?? BUILD_KILL_MS) / 1000 + ' s and was stopped' }), opts.killMs ?? BUILD_KILL_MS);
		try {
			worker = makeWorker();
			worker.onmessage = (event) => done(event.data ?? { error: 'the program returned nothing' });
			worker.onerror = (event) => {
				event.preventDefault?.();
				done({ error: 'the program could not run here: ' + (event?.message || 'its worker failed') });
			};
			worker.postMessage({ code: job.code, seed: job.seed, name: job.name });
		} catch (error) {
			done({ error: 'the program could not run here: ' + String(/** @type {any} */ (error)?.message ?? error) });
		}
	});
}
