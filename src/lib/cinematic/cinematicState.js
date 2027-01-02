// 100 C1 — THE CINEMATIC VIEW'S FRONT DOOR (a boot-path leaf: the offer probe and the switch's calls).
// The switch itself, three/webgpu and the lighting are a LAZY chunk (./cinematicView.js) that only a
// desktop that pressed the switch ever downloads. That chunk imports no app store: what it needs from
// the app (the renderer, scene, camera, the toast) is handed over here as `ctx`, which keeps its
// preload list (its static import closure) a handful of files instead of the whole app.
import { get } from 'svelte/store';
import { deviceClass, browserSaysMobile } from '../deviceClass.js';
import { isVRMode, globalRenderer, globalScene, globalCamera } from '../../stores/sceneStore';
import { showToast } from '../../stores/appStore';
import { safeStorage } from '../safeStorage';
import { waterViewState } from '../water/waterRuntime.js';
import { offerVerdict, asQuality, asLightMode, HEADSET_UA } from './cinematicOffer.js';
import { cinematicPrefs, cinematicState, cinematicDisabled } from './cinematicStore.js';
import { mainContextReleased } from '../render/view.js';

export { cinematicPrefs, cinematicState, cinematicCosts, disableCinematic } from './cinematicStore.js';

/** @type {Promise<boolean> | null} */
let probing = null;
let probedFor = '';

/** a Chromium browser (the WebGPU path the lighting was proven on) */
function chromium() {
	/** @type {any} */
	const nav = typeof navigator !== 'undefined' ? navigator : {};
	const brands = nav.userAgentData?.brands;
	if (Array.isArray(brands)) return brands.some((/** @type {any} */ b) => /Chromium|Google Chrome|Microsoft Edge/.test(String(b?.brand)));
	return /Chrome\/|Edg\//.test(String(nav.userAgent || ''));
}

/** Ask whether this device gets the switch (no download; an adapter request, once). */
export function probeCinematic() {
	if (probing && probedFor === cinematicDisabled.reason) return probing;
	probedFor = cinematicDisabled.reason;
	probing = (async () => {
		/** @type {any} */
		const nav = typeof navigator !== 'undefined' ? navigator : {};
		const facts = {
			desktop: get(deviceClass) === 'desktop' && !browserSaysMobile(),
			quest: HEADSET_UA.test(String(nav.userAgent || '')),
			xr: !!get(isVRMode),
			gpu: !!nav.gpu,
			chromium: chromium(),
			adapter: false,
			fallbackAdapter: false,
			disabled: cinematicDisabled.reason
		};
		if (facts.desktop && !facts.quest && facts.gpu && facts.chromium && !facts.disabled) {
			try {
				const adapter = await nav.gpu.requestAdapter();
				facts.adapter = !!adapter;
				facts.fallbackAdapter = !!(adapter?.info?.isFallbackAdapter ?? adapter?.isFallbackAdapter);
				// e2e on software-GL runners (cinematic-view suite): a SwiftShader adapter counts, nothing else changes
				if (safeStorage.getItem('debugCinematicSoftware') === '1') facts.fallbackAdapter = false;
			} catch {
				facts.adapter = false;
			}
		}
		const v = offerVerdict(facts);
		cinematicState.update((s) => ({ ...s, offered: v.offered, why: v.why }));
		return v.offered;
	})();
	return probing;
}

// 103 H11: no switch to mount any more — the Preview pill (components/preview/PreviewPill.svelte, lazy,
// mounted by Menu.svelte on every non-phone editor screen) reads `cinematicState.offered` and lights its
// "Preview" part as the switch wherever the view is offered.

/** what the lazy switch needs from the app */
function ctx() {
	return {
		gl: /** @type {any} */ (get(globalRenderer)),
		scene: /** @type {any} */ (get(globalScene)),
		camera: () => /** @type {any} */ (get(globalCamera)),
		toast: (/** @type {string} */ msg) => showToast(msg),
		// C2-3: the water runtime's entries + underwater test (boot code already; the view chunk imports no app module)
		water: waterViewState,
		noWater: safeStorage.getItem('debugCinematicNoWater') === '1',
		noHairLines: safeStorage.getItem('debugCinematicNoHairLines') === '1'
	};
}

/** the lazy half @returns {Promise<typeof import('./cinematicView.js')>} */
export function cinematicView() {
	return import('./cinematicView.js');
}

/** the last thing that was asked */
let wish = false;
/** turn the view on or off on this device @param {boolean} on @param {boolean} [cover] keep the last picture over the 3D area until the first new one: not for a scene that is only opening */
export async function setCinematic(on, cover = true) {
	wish = on;
	if (on && !(await probeCinematic())) return false;
	if (wish !== on) return false; // on waits for the graphics card's answer, off does not: a later wish came first
	cinematicPrefs.update((p) => ({ ...p, on }));
	const v = await cinematicView();
	if (wish !== on) return false;
	return on ? v.enterCinematic({ ...ctx(), cover }) : v.leaveCinematic();
}

/** the switch's press and the keyboard shortcut: while the view starts a press stops the start, while it leaves a press does nothing */
export function toggleCinematic() {
	const s = get(cinematicState);
	if (s.mode === 'leaving') return Promise.resolve(false);
	return setCinematic(s.mode === 'off');
}

/** pick the quality step (applies live when the view is on) @param {any} q */
export async function setCinematicQuality(q) {
	cinematicPrefs.update((p) => ({ ...p, quality: asQuality(q) }));
	if (get(cinematicState).mode === 'on') (await cinematicView()).requalify();
}

/**
 * 106 S3: Reflections / Global light on this device (On / Off / Auto; applies live while the view is on)
 * @param {'reflections' | 'globalLight'} which @param {'auto' | 'on' | 'off'} mode
 */
export async function setCinematicLight(which, mode) {
	if (which !== 'reflections' && which !== 'globalLight') return;
	cinematicPrefs.update((p) => ({ ...p, [which]: asLightMode(mode) }));
	if (get(cinematicState).mode === 'on') (await cinematicView()).requalify();
}

/** "Scene's own look" on this device: the scene's curve and bloom in the Cinematic view (applies live) @param {boolean} on */
export async function setCinematicOwnLook(on) {
	cinematicPrefs.update((p) => ({ ...p, ownLook: on === true }));
	if (get(cinematicState).mode === 'on') (await cinematicView()).followLook();
}

/**
 * A headset session needs the standard renderer's context, and the browser gives a session only for a moment after the press:
 * turn the view off first and say whether there is still time to ask.
 * @param {number} [ms] @returns {Promise<boolean>} false = it took too long: the person has to press again
 */
export async function leaveForHeadset(ms = 4000) {
	const end = Date.now() + ms;
	void cinematicView().then((v) => v.leaveCinematic()).catch(() => {});
	while (get(cinematicState).mode !== 'off' || mainContextReleased()) {
		if (Date.now() >= end) return false;
		await new Promise((resolve) => setTimeout(resolve, 20));
	}
	return /** @type {any} */ (navigator).userActivation?.isActive !== false;
}

/** a headset session starting: the view gives the frame back first (XR draws through WebGL) */
isVRMode.subscribe((vr) => {
	if (vr && get(cinematicState).mode !== 'off') void cinematicView().then((v) => v.leaveCinematic());
});
