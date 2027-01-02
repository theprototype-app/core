// Module SDK — api.sandbox: a small function from the scene, run over many items in the sandbox (sandbox/batch.js, which
// holds every rule and limit). One slice of the api object makeApi() assembles (sdk/index.js, the ONE table). Only
// this stub is at boot: the first batch loads the rest, and the engine.

import { sceneClearHandlers } from './registries.js';

let clears = 0;
sceneClearHandlers.push(() => void clears++);

/** @param {import('./context.js').SdkContext} ctx */
export const sdkSandbox = ({ onDispose }) => ({
	sandbox: {
		/**
		 * Resolves to a batch: `run(params) -> Float32Array | null`, `state`, `reason`, `columns`, `dispose()`. Rejects
		 * when the call itself is wrong. See MODULES.md, "A function from the scene over many items".
		 * @param {import('../sandbox/batch.js').BatchSpec} spec @returns {Promise<import('../sandbox/batch.js').Batch>}
		 */
		batch(spec) {
			const at = clears;
			const made = import('../sandbox/batch.js').then((m) => {
				const b = m.openBatch(spec, release);
				if (at !== clears) b.dispose(); // the scene it was for is gone
				return b;
			});
			// journaled now, not when it has loaded: an unload in between frees it as it arrives
			const release = onDispose(() => made.then((b) => b.dispose(), () => {}), 'sandbox.batch');
			return made;
		}
	}
});

/** 34 R6 (T2): what each member does to the module's lifecycle (sdk/lifecycle.js SURFACE_KINDS). */
sdkSandbox.surface = { 'sandbox.batch': 'registers' };
