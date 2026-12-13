// Module SDK: the camera a module can aim with.
// One slice of the api object makeApi() assembles (sdk/index.js, the ONE table).

import { get } from 'svelte/store';
import { globalCamera, globalRenderer } from '../../stores/sceneStore';

/** @param {import('./context.js').SdkContext} _ctx */
export function sdkPointerSeam(_ctx) {
	return {
		/**
		 * DEVX #31: the camera the user is looking through right now — the play camera in Play,
		 * a previewed scene camera, the editor camera, or the headset's XR camera. LOCAL,
		 * read-only: aim with it, never move it. @returns {any} THREE.Camera | null
		 */
		camera() {
			/** @type {any} */
			const r = get(globalRenderer);
			if (r?.xr?.isPresenting) return r.xr.getCamera();
			return get(globalCamera) ?? null;
		},
	};
}

/** 34 R6 (T2): what each member does to the module's lifecycle — see SURFACE_KINDS in
 * sdk/lifecycle.js. tests/unit/moduleLifecycle.test.js holds every 'registers' member to a
 * teardown path; a member missing here fails it. */
sdkPointerSeam.surface = {
	camera: 'read',
};
