// light-add-freeze: a light that was just added is let into the pictures once the programs that
// draw with it exist.
//
// Both renderers build the lights into every lit program (the Normal view: how many of each kind
// and of their shadows; the Cinematic view: each light's id), so one more light asked for ALL of
// them again, in the frame that first drew it: 1 to 3 s without a picture in a scene with hair or
// fur on a fast desktop card, and in the Cinematic view a second stop two seconds later for the
// hair lines. createLight (geometries.svelte.js) therefore holds the light out of the DRAWING only
// (`gate`: its `layers.test` answers no); it is in the scene, selected, saved, undone and sent to
// other people as before. Here the programs for the scene WITH the light are made beside the
// drawing, then the gate opens for good:
//   Normal    : render/warm.js compiles the scene's parts between frames, the gate open only inside
//               each compile; three keeps every variant a material was compiled for, so the frames
//               drawn meanwhile (without the light) and the one after (with it) both find theirs.
//   Cinematic : a stand-in for the scene with a list of lights of its own (three keeps that list per
//               scene object) is compiled; the gate is open only while that list is taken. Programs
//               are kept by their key, which holds the lights but not which list they came from.
// Whatever goes wrong or takes longer than ARRIVAL_MS lets the light in as before: late is a stop,
// never a light that stays dark. A lazy module: loaded with the first light that is added.
import { get } from 'svelte/store';
import { globalRenderer, globalCamera, globalScene } from '../../stores/sceneStore';
import { cinematicState } from '../cinematic/cinematicStore.js';
import { frameExact } from '../recording/recordingStores.js';
import { loading } from '../sceneLoader';

/** the longest a new light is kept out of the pictures (wall time) */
export const ARRIVAL_MS = 4000;
/** how long what was made for the stand-in is held after the light is in: the pictures have taken the programs over by then */
const HOLD_AFTER_MS = 3000;

/** @typedef {{ how: 'none' | 'skip' | 'normal' | 'cinematic', ready: boolean, ms: number, programs: number, failed: number }} Arrival
 * `failed`: preparations that ended in an error (their programs are made by the first picture with the light, as before the hold) */

/** e2e / debug: every arrival of this page, the newest last @type {Arrival[]} */
const arrivals = [];
export const lightArrivalDebug = () => arrivals.slice(-20);

/** a scene is opening (its lights come together), or a video is made frame by frame (every frame is waited for): no light is held */
export const noHold = () => loading() || get(frameExact);

const appDeps = {
	scene: () => get(globalScene),
	camera: () => get(globalCamera),
	renderer: () => get(globalRenderer),
	mode: () => get(cinematicState).mode,
	noHold,
	warm: () => import('./warm.js'),
	cinematic: () => import('../cinematic/cinematicView.js'),
	now: () => performance.now(),
	later: (/** @type {() => void} */ f, /** @type {number} */ ms) => void setTimeout(f, ms)
};

/** @param {any} o @param {any} scene */
function inScene(o, scene) {
	for (let p = o; p; p = p.parent) if (p === scene) return true;
	return false;
}

/**
 * Make the programs the scene asks for with `light` in it, then open its gate. Resolves when the
 * light may be drawn; never rejects. The caller takes the gate off the light afterwards.
 * @param {any} light in the scene already, held by `gate`
 * @param {{ open: boolean }} gate what the light's `layers.test` asks
 * @param {Partial<typeof appDeps>} [over] tests
 * @returns {Promise<Arrival>}
 */
export async function lightArrives(light, gate, over = {}) {
	const d = { ...appDeps, ...over };
	const t0 = d.now();
	const left = () => ARRIVAL_MS - (d.now() - t0);
	/** @type {Arrival} */
	const out = { how: 'none', ready: false, ms: 0, programs: 0, failed: 0 };
	let ended = false;
	/** @type {(() => void) | null} */
	let drop = null;
	/** the light counts only inside `f` (synchronous) @template T @param {() => T} f @returns {T} */
	const letIn = (f) => {
		if (ended) return f(); // the light is in for good
		gate.open = true;
		try {
			return f();
		} finally {
			gate.open = false;
		}
	};
	try {
		const scene = d.scene();
		const mode = d.mode();
		if (!scene || !inScene(light, scene) || d.noHold()) out.how = 'skip';
		else if (mode === 'on') {
			const view = await d.cinematic();
			if (inScene(light, scene) && !d.noHold()) {
				const lit = Object.create(scene); // the same scene, read live; only what three keeps PER SCENE OBJECT is its own: the list of lights
				lit.background = null; // (no backdrop of its own is made for it)
				const made = letIn(() => view.prepareLights(lit, letIn));
				drop = made?.drop ?? null;
				// taken with the light in it? else nothing useful is being made: let it in now
				if (made?.lights.includes(light)) {
					out.how = 'cinematic';
					out.ready = await Promise.race([
						made.done.then((/** @type {any} */ res) => ((out.failed = res?.failed ?? 0), true)),
						new Promise((r) => d.later(() => r(false), Math.max(0, left())))
					]);
				}
			}
		} else if (mode === 'off') {
			const [renderer, camera] = [d.renderer(), d.camera()];
			if (renderer?.isWebGLRenderer && !renderer.xr?.isPresenting && camera) {
				const W = await d.warm();
				if (inScene(light, scene) && !d.noHold()) {
					const res = await W.warmPrograms(renderer, scene, camera, scene, { timeoutMs: Math.max(0, left()), around: letIn });
					out.how = 'normal';
					out.ready = res.ready;
					out.programs = res.programs;
				}
			}
		}
		// 'entering' / 'leaving': every program is being made anyway
	} catch {
		// made by the first picture, as before
	} finally {
		ended = true;
		gate.open = true;
		out.ms = Math.round(d.now() - t0);
		arrivals.push(out);
		if (drop) d.later(drop, HOLD_AFTER_MS);
	}
	return out;
}
