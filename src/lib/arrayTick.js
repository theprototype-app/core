import { objectsGroup } from '../stores/sceneStore';
import { relief } from './relief/reliefGate.js';
import { wet } from './weather/wetGate.js';

// 102b-arrange row 1: the per-frame entry for arrays — ONE line in Scene's useTask (editor, Play and
// exported games share Scene.svelte). The textPathTick shape: the runtime is a lazy chunk imported
// only once a scene holds an array; a scene with none pays a scan per scene poke (and one a second).

const FALLBACK_MS = 1000;

let wanted = true;
let lastScan = 0;
/** @type {any[]} */
let carriers = [];
/** @type {null | ((carriers: any[], root: any) => void)} */
let tick = null;
let loading = false;
let ever = false;
/** hair looks (hair/hairRuntime.js): lazy, told after each look @type {any} */
let hair;

/** the hair part, or the wait for it: a scene shown before it is there has bald heads in its first pictures */
export const hairPart = () => (hair ??= import('./hair/hairRuntime.js').then((m) => ((hair = m), (wanted = true)), () => (hair = null)));
/** the last look met hair that is not on its heads yet: its part is still loading, or it grows at a later look */
export const hairComing = () => !!hair && (!hair.scanHair || !!hair.growsStill?.());

objectsGroup.subscribe(() => {
	wanted = true;
});

/** @param {any} root objectsGroup @param {number} now ms */
export function tickArraysLazy(root, now) {
	if (!root) return;
	if (wanted || now - lastScan > FALLBACK_MS) {
		wanted = false;
		lastScan = now;
		/** @type {any[]} */
		const found = [];
		root.traverse((/** @type {any} */ o) => {
			if (o !== root && o.userData?.array) found.push(o);
			if ([o.material].flat().some((m) => m?.userData?.relief)) relief(); // the same look finds deep relief
			if (o.userData?.wet) wet('wake'); // the same look finds an object with a wetness of its own
			if (o.userData?.hair || o.userData?.fur) hairPart();
		});
		carriers = found;
		hair?.scanHair?.(root);
	}
	if (tick) {
		// the last array went: one more pass lets the runtime drop its copies, then it rests
		if (carriers.length || ever) tick(carriers, root);
		ever = carriers.length > 0;
		return;
	}
	if (loading || !carriers.length) return;
	loading = true;
	import('./arrayRuntime.js')
		.then((m) => {
			tick = m.tickArrays;
		})
		.catch((err) => console.log('array runtime failed to load', err))
		.finally(() => (loading = false));
}

/** a scene poke the runtime's own writes do not make (the Inspector's live preview calls it) */
export function arraysChanged() {
	wanted = true;
}
