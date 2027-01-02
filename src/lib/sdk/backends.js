// Module SDK — UV-unwrap, boolean, shader and audio-device backends.
// One slice of the api object makeApi() assembles (sdk/index.js, the ONE table).


/** @param {import('./context.js').SdkContext} ctx */
export function sdkBackends(ctx) {
	const { moduleId, moduleName, onDispose } = ctx;
	return {
		/**
		 * P12 seam: add a UV UNWRAP backend, which then appears in the UV editor's Unwrap menu
		 * beside the built-in projections.
		 *
		 * This is how a heavier unwrapper (xatlas and friends) can ship WITHOUT weighing down
		 * the core bundle: the module owns the library, core keeps the projections that always
		 * work. `run(faces, options)` is the same contract the built-ins implement, and it may
		 * be ASYNC — which is what makes a wasm backend possible. A module can carry the .wasm
		 * INSIDE its own zip and reach it through `api.assetUrl`, so it needs no network and
		 * trips no CSP.
		 * @param {string} key @param {string} label
		 * @param {(faces: any[], options: any) => any} run
		 */
		registerUnwrapBackend: (key, label, run) => {
			// T2: it had NO teardown — an unloaded module's unwrapper stayed in the UV
			// editor's menu, running code from a module that was gone. Disposer journaled
			// synchronously, a late registration undoes itself (the registerPostEffect shape)
			let off = /** @type {(() => void)|null} */ (null);
			let disposed = false;
			onDispose(() => {
				disposed = true;
				if (off) off();
			}, 'unwrapBackend');
			// dynamic, like the other late imports here: uvUnwrap stays out of the SDK's static
			// graph (the cycle guard)
			return import('../uvUnwrap').then((m) => {
				off = m.registerUnwrapBackend(`mod-${moduleId}-${key}`, label, run);
				if (disposed) off();
			});
		},


		/**
		 * Plan 99 K7: supply the engine of the Boolean tool (Union / Subtract / Intersect). The app keeps its
		 * guards, materials, undo and sync; a backend is ONLY the evaluate step, on plain numbers.
		 *
		 * `load()` is called right before a boolean and resolves to the engine (start a wasm here, on first use,
		 * and cache it). The engine is SYNCHRONOUS: `engine(a, b, op)` with `op` 'union' | 'subtract' |
		 * 'intersect' and each operand `{position: Float32Array, props: Float32Array, size}`: a triangle soup
		 * (9 position floats per triangle, both operands in one frame, winding outward) and `size` more floats
		 * per corner. Interpolate ALL of `props` linearly onto every corner you create and return the same
		 * shape. Return null, or throw, for inputs you cannot take (an open mesh): the built-in engine then
		 * answers. The answer is checked before it is used.
		 * @param {string} key @param {string} label
		 * @param {() => Promise<(a: any, b: any, op: string) => any>} load
		 */
		registerBooleanBackend: (key, label, load) => {
			if (typeof load !== 'function') throw new Error('registerBooleanBackend: load must be a function');
			let off = /** @type {(() => void)|null} */ (null);
			let disposed = false;
			onDispose(() => {
				disposed = true;
				if (off) off();
			}, 'booleanBackend');
			// through meshBoolean (which re-exports it): the core then stays in the boolean's own build file (ceiling 900)
			return import('../meshBoolean').then((m) => {
				off = m.registerBooleanBackend(`mod-${moduleId}-${key}`, label, load);
				if (disposed) off();
			});
		},

		/**
		 * 23-A5: supply an AUDIO DEVICE kind — an instrument, an effect, a speaker — the
		 * audioDevices spec `{kind, label, icon, group, ports, params, build(ctx, node,
		 * params), onParam, onNote, mesh, toolbox}` (see audioDevices.js). The kind is
		 * NAMESPACED `mod-<moduleId>-<kind>`; it appears in the viewport Add menu under
		 * Devices, and objects carrying it build the moment it registers. A peer without
		 * your module (or a scene opened after it is disabled) holds those objects as inert
		 * placeholders with their document intact — the fallback belongs to the registry.
		 *
		 * The disposer is recorded SYNCHRONOUSLY and a late registration undoes itself if
		 * teardown already ran (the registerPostEffect lesson); a NEW registration is never
		 * removed by an OLD teardown (the registry guards by identity).
		 *
		 * RESOLVES TO THE NAMESPACED KIND — await it, then `api.audio.addDevice(kind)`.
		 * @param {any} spec
		 * @returns {Promise<string>}
		 */
		registerAudioDevice: (spec) => {
			if (!spec || typeof spec.kind !== 'string' || !spec.kind) throw new Error('registerAudioDevice: a spec needs a kind');
			const full = `mod-${moduleId}-${spec.kind}`;
			let off = /** @type {(() => void)|null} */ (null);
			let disposed = false;
			onDispose(() => {
				disposed = true;
				if (off) off();
			}, 'audioDevice');
			const install = (/** @type {any} */ m) => {
				// moduleId rides the installed spec (23-D3): moduleRequirements resolves a
				// device KIND back to the module a scene needs through it
				const disposer = m.registerAudioDevice({ ...spec, kind: full, group: spec.group ?? moduleName, moduleId });
				off = disposer;
				if (disposed) disposer();
				return full;
			};
			// ALWAYS through the import, never a synchronous install when the ref happens to be
			// primed: the guard above is only load-bearing on the async path, and one code path
			// is one thing to prove (the registerPostEffect shape, whose suite proved it)
			return import('../audioDevices').then(install);
		}
	};
}

/** 34 R6 (T2): what each member does to the module's lifecycle — see SURFACE_KINDS in
 * sdk/lifecycle.js. tests/unit/moduleLifecycle.test.js holds every 'registers' member to a
 * teardown path; a member missing here fails it. */
sdkBackends.surface = {
	registerUnwrapBackend: 'registers',
	registerBooleanBackend: 'registers',
	registerAudioDevice: 'registers'
};
