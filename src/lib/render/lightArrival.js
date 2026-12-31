// light-add-freeze, prepare-at-once: the lazy half of lightSet.js. The set of lights changed (one more, one less, a shadow
// switched) and the pictures still show the old one; here the programs for the NEW set are made beside the drawing, then
// the pictures get it for good:
//   Normal    : render/warm.js compiles the scene's parts between frames, the change open only inside
//               each compile; three keeps every variant a material was compiled for, so the frames
//               drawn meanwhile (the old set) and the one after (the new one) both find theirs.
//   Cinematic : a stand-in for the scene with a list of lights of its own (three keeps that list per
//               scene object) is compiled; the change is open only while that list is taken. Programs
//               are kept by their key, which holds the lights but not which list they came from.
// ONE SET AFTER THE OTHER: changes that come together are one new set, one that comes while a set is being made waits for
// the next. Two sets made side by side were both wrong: neither had the other's light in it.
// Whatever goes wrong or takes longer than ARRIVAL_MS lets the change in as before: late is a stop,
// never a light that stays dark. Loaded with the first change.
import { Object3D, WebGLRenderTarget } from 'three';
import { get } from 'svelte/store';
import { globalRenderer, globalCamera, globalScene } from '../../stores/sceneStore';
import { cinematicState } from '../cinematic/cinematicStore.js';
import { frameExact } from '../recording/recordingStores.js';
import { loading } from '../sceneLoader';
import { shadowCasters } from './shadowPrograms.js';
import { lightNote } from './lightNote.js';

/** stands in for a shadow map: a program is made for what kind of target it draws into @type {any} */
let mapLike = null;

/** the longest one set is kept out of the pictures (wall time); a change that comes while another set is made waits for that one first */
export const ARRIVAL_MS = 4000;
/** how long what was made for the stand-in is held after the set is in: the pictures have taken the programs over by then */
const HOLD_AFTER_MS = 3000;

/** @typedef {{ how: 'none' | 'skip' | 'normal' | 'cinematic', ready: boolean, ms: number, programs: number, failed: number }} Arrival
 * `failed`: preparations that ended in an error (their programs are made by the first picture with the new set, as before the hold) */

/** e2e / debug: every set of this page, the newest last @type {Arrival[]} */
const arrivals = [];
export const lightArrivalDebug = () => arrivals.slice(-20);

/** a scene is opening (its lights come together), or a video is made frame by frame (every frame is waited for): nothing is held */
const noHold = () => loading() || get(frameExact);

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

/** @typedef {import('./lightSet.js').LightChange} LightChange */
/** @type {{ change: LightChange, done: () => void }[]} */
let waiting = [];
let busy = false;

/** Until every change so far is in the pictures, at most `ms`: a still taken meanwhile would be one without it (photo/photoMode.js).
 * @param {number} [ms] @returns {Promise<void>} */
export async function lightsSettled(ms = ARRIVAL_MS) {
	const until = performance.now() + ms;
	while ((busy || waiting.length) && performance.now() < until) await new Promise((r) => setTimeout(r, 30));
}

/** The pictures get this change as soon as its programs are there. Resolves then; never rejects.
 * @param {LightChange} change @param {Partial<typeof appDeps>} [over] tests @returns {Promise<void>} */
export function lightsChange(change, over) {
	return new Promise((done) => {
		waiting.push({ change, done });
		if (!busy) void work(over);
	});
}

/** @param {Partial<typeof appDeps>} [over] */
async function work(over) {
	busy = true;
	const shown = lightNote();
	try {
		await new Promise((r) => setTimeout(r)); // what one click deletes comes together
		while (waiting.length) {
			const set = waiting;
			waiting = [];
			await prepareSet(set.map((w) => w.change), over);
			for (const w of set) {
				w.change.end(); // all in the same picture
				w.done();
			}
		}
	} finally {
		busy = false;
		shown();
	}
}

/**
 * Make the programs the scene asks for with `changes` in it, then open them. Resolves when they may
 * be drawn; never rejects.
 * @param {LightChange[]} changes
 * @param {Partial<typeof appDeps>} [over] tests
 * @returns {Promise<Arrival>}
 */
export async function prepareSet(changes, over = {}) {
	const d = { ...appDeps, ...over };
	const t0 = d.now();
	const left = () => ARRIVAL_MS - (d.now() - t0);
	/** @type {Arrival} */
	const out = { how: 'none', ready: false, ms: 0, programs: 0, failed: 0 };
	let ended = false;
	/** @type {(() => void) | null} */
	let drop = null;
	/** the Normal view: right after the pictures got the set @type {(() => void) | null} */
	let settle = null;
	const open = (/** @type {boolean} */ on) => changes.forEach((c) => c.open(on));
	const wanted = (/** @type {any} */ scene) => changes.some((c) => c.here(scene)) && !d.noHold();
	/** the new set counts only inside `f` (synchronous) @template T @param {() => T} f @returns {T} */
	const letIn = (f) => {
		if (ended) return f(); // it is in for good
		open(true);
		try {
			return f();
		} finally {
			open(false);
		}
	};
	try {
		const scene = d.scene();
		const mode = d.mode();
		if (!scene || !wanted(scene)) out.how = 'skip';
		else if (mode === 'on') {
			const view = await d.cinematic();
			await view.preparedAll?.(Math.max(0, left())); // (one at a time there: render/compile.js)
			if (left() > 0 && wanted(scene)) {
				const lit = Object.create(scene); // the same scene, read live; only what three keeps PER SCENE OBJECT is its own: the list of lights
				lit.background = null; // (no backdrop of its own is made for it)
				const made = letIn(() => view.prepareLights(lit, letIn));
				drop = made?.drop ?? null;
				// taken with the changes in it? else nothing useful is being made: let them in now
				if (made && changes.every((c) => !c.here(scene) || c.taken(made.lights))) {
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
				if (wanted(scene)) {
					const res = await W.warmPrograms(renderer, scene, camera, scene, { timeoutMs: Math.max(0, left()), around: letIn });
					out.how = 'normal';
					out.ready = res.ready;
					out.programs = res.programs;
					// a shadow pass draws before the picture counts its lights: with the numbers of the picture before. Counted
					// here once, its programs are those of the new set from the first picture on
					settle = () => renderer.compile?.(new Object3D(), camera, scene);
					const casters = renderer.shadowMap?.enabled && left() > 0 && wanted(scene) ? letIn(() => shadowCasters(scene)) : null;
					if (casters) {
						mapLike ??= new WebGLRenderTarget(1, 1);
						const more = await W.warmPrograms(renderer, casters.object, camera, casters.scene, { timeoutMs: Math.max(0, left()), around: letIn, target: mapLike });
						out.ready &&= more.ready;
						out.programs += more.programs;
						const count = settle;
						settle = () => (count(), casters.hold());
					}
				}
			}
		}
		// 'entering' / 'leaving': every program is being made anyway
	} catch {
		// made by the first picture, as before
	} finally {
		ended = true;
		open(true);
		try {
			settle?.();
		} catch {
			// counted by the next picture
		}
		out.ms = Math.round(d.now() - t0);
		arrivals.push(out);
		if (drop) d.later(drop, HOLD_AFTER_MS);
	}
	return out;
}
