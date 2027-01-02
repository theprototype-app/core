// The scene's own Look (its post effects) as this person would see it in the standard view: the scene's list with the one of
// the camera looked through, nothing in wireframe or with post effects switched off here. The Cinematic view draws none of
// these itself; this is how it knows what the scene asks for.
import { get } from 'svelte/store';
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
