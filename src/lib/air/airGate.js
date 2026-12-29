// Mist Bank and Light Beam: all the BOOT carries. The rest is lazy (airLook.js), asked for when such a node first ticks.

/** @type {typeof import('./airLook.js') | null} */
let look = null;
let retryAt = 0;
let restUntil = 0;

/** A node of the family ticked on an object. @param {'mist' | 'beam'} kind @param {string} key @param {any} object @param {any} data */
export function noteAir(kind, key, object, data) {
	if (look) return look.noteAir(kind, key, object, data);
	if (performance.now() < retryAt) return;
	retryAt = performance.now() + 5000; // a failed load asks again
	import('./airLook.js').then((m) => (look = m), () => {});
}

/** every frame (sim/runtime.js tickSim) @param {any} root @param {any} camera */
export function tickAirLazy(root, camera) {
	if (!look || performance.now() < restUntil) return;
	// a look must never stop the frame: on an error it goes away for a while
	try {
		look.tickAir(root, camera);
	} catch (e) {
		restUntil = performance.now() + 5000;
		console.error('air:', e);
		look.clearAir();
	}
}
