// Rain and wet surfaces: all the BOOT carries. The rest is one lazy chunk (wetRuntime.js), asked for the first time a
// scene has rain, an object has a wetness of its own (arrayTick.js looks) or a wet node ticks.
import { isLocked } from '../../stores/sceneStore.js';
import { fine } from '../render/view.js';

/** @type {any} */
let m;
let busy = false;
let retryAt = 0;
let restUntil = 0;
/** the newest call of each name: wet nodes call again every frame, so an older one is never missed @type {Map<string, any[]>} */
const waiting = new Map();

function load() {
	// a loaded scene's hair first: what is wet makes long programs of its own, and beside them the hair came late (it is asked again every frame)
	if (busy || performance.now() < retryAt || fine.making > 0) return;
	busy = true;
	import('./wetRuntime.js')
		.then((/** @type {any} */ x) => {
			m = x;
			for (const [name, args] of waiting) m[name](...args);
			waiting.clear();
		})
		.catch(() => ((busy = false), (retryAt = performance.now() + 5000)));
}

/** Call an export of the chunk, now or once it is here. @param {string} name @param {any[]} args */
export function wet(name, ...args) {
	if (m) return m[name](...args);
	waiting.set(name, args);
	load();
}
/** every frame, after everything that poses a roof @param {any} root */
export function tickWetLazy(root) {
	if (m) {
		if (performance.now() < restUntil) return;
		// a look must never stop the frame: on an error it goes away for a while
		try {
			m.tick(root);
		} catch (e) {
			restUntil = performance.now() + 5000;
			console.error('rain:', e);
			m.stop();
		}
	} else if (waiting.size) load(); // the last try failed
}
/** a bone chain's spring as wet as its object is: heavier, slower, less wind @template T @param {any} o @param {T} p @returns {T} */
export const soaked = (o, p) => m?.soaked(o, p) ?? p;
/** the rain has stopped and everything is dry again */
export const driedOut = () => m?.driedOut();
// a Set Rain that still waits belongs to the run that fired it
isLocked.subscribe((on) => on !== true && waiting.delete('runPlayRain'));
