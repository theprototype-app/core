// The scene's own Look (its post effects) as this person would see it in the standard view: the scene's list with the one of
// the camera looked through, nothing in wireframe or with post effects switched off here. The Cinematic view draws none of
// these itself; this is how it knows what the scene asks for.
import { get } from 'svelte/store';
import { cinematicPrefs } from './cinematicStore.js';
import { viewMode } from '../../stores/sceneStore';
import { lookCameraUuid } from '../filmLook';
import { POST_SCENE_KEY, resolvedDoc, postEnabledLocal, effectivePostStack } from '../scenePost';

/** @returns {import('../scenePost').PostEntry[]} the entries that are on */
export function ownLook() {
	const through = lookCameraUuid(); // the camera object looked through (Outline.svelte), '' = the editor's own
	return effectivePostStack({
		stack: resolvedDoc(POST_SCENE_KEY),
		cameraStack: through ? /** @type {any} */ (resolvedDoc(through)) : null,
		mode: String(get(viewMode)),
		localEnabled: get(postEnabledLocal)
	});
}

/** a Volumetric fog effect that would show: the chip names it @returns {boolean} */
export const volumetricFogOn = () => ownLook().some((e) => e.kind === 'volumetricfog' && Number(e.params?.amount ?? 1) > 0 && Number(e.params?.density ?? 1) > 0);

const num = (/** @type {any} */ v, /** @type {number} */ or) => (v !== undefined && v !== null && Number.isFinite(Number(v)) ? Number(v) : or);

/** @typedef {{ kind: 'curve', mode: string, whitePoint: number, middleGrey: number } | { kind: 'bloom', strength: number, threshold: number, smooth: number, radius: number }} LookStep */

/**
 * The two parts of a Look the Cinematic view can take over, in the scene's order: its curve and its bloom.
 * The bloom's strength: postprocessing averages its blurs, three's BloomNode adds five that weigh 3 together.
 * @param {any[]} entries @returns {LookStep[]} */
export function lookSteps(entries) {
	/** @type {LookStep[]} */
	const out = [];
	for (const { kind, params: p = {} } of entries) {
		if (kind === 'tonemapping') out.push({ kind: 'curve', mode: String(p.mode ?? 'AGX'), whitePoint: num(p.whitePoint, 4), middleGrey: num(p.middleGrey, 0.6) });
		else if (kind === 'bloom') out.push({ kind: 'bloom', strength: num(p.intensity, 1) / 3, threshold: num(p.luminanceThreshold, 0.9), smooth: Math.max(0.001, num(p.luminanceSmoothing, 0.025)), radius: num(p.radius, 0.85) });
	}
	return out;
}

/** what this device's switch "Scene's own look" gives the picture, null = the view's own look @returns {LookStep[] | null} */
export function lookForView() {
	if (!get(cinematicPrefs).ownLook) return null;
	const steps = lookSteps(ownLook());
	return steps.length ? steps : null;
}

/** what makes another picture program; the numbers alone do not @param {LookStep[] | null} look */
export const lookKey = (look) => (look ? look.map((s) => (s.kind === 'curve' ? 'curve:' + s.mode : 'bloom')).join('+') : '');
