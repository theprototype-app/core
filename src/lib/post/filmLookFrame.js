// boot-diet-195: the FILM LOOK's per-frame code, lazy (postEffects.loadFilmLook). The dof and letterbox entries stay
// registered in postEffects (pickers, documents and the planner need them at boot); what they BUILD and what they
// do every frame is here: the lens and its focus pull, the matte, and the look params a sequencer property track
// may pose (lookProps). It rides the video-desk lazy file (vite.config.ts), fetched the first time a look
// document holds one of these entries. Behaviour is the code postEffects carried before, unchanged.
import { DepthOfFieldEffect, Effect } from 'postprocessing';
import { Uniform } from 'three';
import { lensOf } from '../filmLookCore';
import { dofFromLens, easeFocus, framingAspect } from './filmLookMath';
import { desiredFocus, lookCameraMarker, lookCameraUuid } from '../filmLook';
import { LIVE_LOOK, liveLookActive, liveLookValue, setLookResolver } from '../lookProps';
import { postEffectDef, postStackFor } from '../scenePost';

/** @param {any} value @param {number} fallback */
function num(value, fallback) {
	const n = Number(value);
	return Number.isFinite(n) ? n : fallback;
}

// ---- 68 V8 + 77 L1: depth of field (postEffects' 'dof' entry) ---------------

/** @param {any} params @param {any} ctx */
export function makeDof(params, ctx) {
		const lens = dofFromLens(num(params.focusDistance, 10), num(params.aperture, 2.8));
		const effect = new DepthOfFieldEffect(ctx.camera, { focusDistance: lens.focusDistance, focusRange: lens.focusRange, bokehScale: lens.bokehScale });
		/** @type {any} */ (effect).__dofParams = params;
		/** @type {any} */ (effect).__focusNow = NaN;
		return effect;
}

/** @param {any} effect @param {number} delta */
export function tickDof(effect, delta) {
		const params = effect.__dofParams ?? {};
		const marker = params.source === 'manual' ? null : lookCameraMarker();
		const live = marker ? lensOf(marker.userData?.camera) : null;
		const wanted = live ? desiredFocus(live, effect.camera) : NaN;
		const desired = Number.isFinite(wanted) ? wanted : num(params.focusDistance, 10);
		effect.__focusNow = easeFocus(effect.__focusNow, desired, delta, live?.focusPull ?? 0);
		const lens = dofFromLens(
			effect.__focusNow,
			Number.isFinite(live?.aperture) ? /** @type {number} */ (live?.aperture) : num(params.aperture, 2.8)
		);
		effect.cocMaterial.focusDistance = lens.focusDistance;
		effect.cocMaterial.focusRange = lens.focusRange;
		if (Math.abs(effect.bokehScale - lens.bokehScale) > 1e-4) effect.bokehScale = lens.bokehScale;
}

// ---- 77 L1: the letterbox matte (postEffects' 'letterbox' entry) -------------

const LETTERBOX_GLSL = `
uniform float matte;
uniform float framing;
uniform float matteOpacity;
void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
	// the picture = the camera's framing (centred in the canvas) cut to the matte (filmLookMath.matteBars)
	float canvas = resolution.x / max(resolution.y, 1.0);
	float f = framing > 0.0 ? framing : canvas;
	vec2 frame = canvas > f ? vec2(f / canvas, 1.0) : vec2(1.0, canvas / f);
	vec2 pic = frame * (matte > f ? vec2(1.0, f / matte) : vec2(matte / f, 1.0));
	vec2 inside = 0.5 * pic;
	vec2 edge = abs(uv - 0.5);
	// one-texel soft edge so the matte line does not crawl
	vec2 px = 1.0 / max(resolution, vec2(1.0));
	vec2 out2 = smoothstep(inside - px, inside, edge) * step(pic, vec2(0.9999));
	float cover = matte > 0.0 ? max(out2.x, out2.y) : 0.0;
	// black in every theme: a matte is part of the picture, not chrome
	outputColor = vec4(mix(inputColor.rgb, vec3(0.0), cover * matteOpacity), inputColor.a);
}`;

/** @param {any} params */
export function makeLetterbox(params) {
	return (
		new Effect('LetterboxEffect', LETTERBOX_GLSL, {
			uniforms: new Map([
				['matte', new Uniform(num(params.aspect, 2.39))],
				['framing', new Uniform(0)],
				['matteOpacity', new Uniform(num(params.opacity, 1))]
			])
		})
	);
}

// the framing of the camera on screen (16:9, 4:3 …), read per frame like the DOF lens
/** @param {any} effect */
export function tickLetterbox(effect) {
		const framing = framingAspect(lookCameraMarker()?.userData?.camera?.aspect ?? '16:9'); // DEFAULT_CAMERA's framing
		const slot = effect.uniforms.get('framing');
		if (slot.value !== framing) slot.value = framing;
}

// ---- 77 L1: LIVE look params -------------------------------------------------

// The look params a sequencer property track may pose (`look.<kind>.<param>`, lookProps) and
// the uniform each one writes — so a posed value reaches the frame with no chain rebuild.
// Kept beside the registrations rather than inside them, so the built-ins read as they did.
/** @type {Record<string, Record<string, (effect: any, value: number) => void>>} */
const LIVE_SETTERS = {
	vignette: {
		offset: (effect, v) => (effect.offset = v),
		darkness: (effect, v) => (effect.darkness = v)
	},
	grain: { opacity: (effect, v) => (effect.blendMode.opacity.value = v) },
	bloom: { intensity: (effect, v) => (effect.intensity = v) },
	chromaticaberration: {
		offsetX: (effect, v) => (effect.offset.x = v),
		offsetY: (effect, v) => (effect.offset.y = v)
	},
	huesaturation: {
		hue: (effect, v) => (effect.hue = v),
		saturation: (effect, v) => (effect.saturation = v)
	},
	brightnesscontrast: {
		brightness: (effect, v) => (effect.brightness = v),
		contrast: (effect, v) => (effect.contrast = v)
	},
	letterbox: {
		aspect: (effect, v) => (effect.uniforms.get('matte').value = v),
		opacity: (effect, v) => (effect.uniforms.get('matteOpacity').value = v)
	}
};
for (const [kind, setters] of Object.entries(LIVE_SETTERS)) {
	const def = postEffectDef(kind);
	if (def) def.live = setters;
}

/** test/debug: which kinds + params can be posed live (the e2e checks it against lookProps) */
export function liveLookKinds() {
	return Object.fromEntries(Object.entries(LIVE_SETTERS).map(([kind, setters]) => [kind, Object.keys(setters).sort()]));
}

/** the first ENABLED entry of `kind` in a camera's own look document @param {string} uuid @param {string} kind */
function cameraLookEntry(uuid, kind) {
	return postStackFor(uuid).effects.find((entry) => entry.kind === kind && entry.enabled) ?? null;
}

// lookProps reads the AUTHORED value through this, so it stays a leaf
setLookResolver((uuid, kind, param) => {
	if (!uuid || uuid === 'scene') return null;
	const entry = cameraLookEntry(uuid, kind);
	if (!entry || !(param in (LIVE_LOOK[kind] ?? {}))) return null;
	const n = Number(entry.params?.[param]);
	return Number.isFinite(n) ? n : null;
});

/**
 * Per frame (Outline's render task): write every posed look param of the camera on screen onto
 * its built effect, and put a released one back to the authored value. Matches by ENTRY ID, so
 * only the camera's own entry is driven, never the scene look's effect of the same kind.
 * @param {{kind: string, id: string, object: any, params: Record<string, any>, def: any, applied?: Record<string, number>}[]} instances
 */
export function applyLiveLook(instances) {
	if (!liveLookActive() && !instances.some((instance) => instance.applied && Object.keys(instance.applied).length)) return;
	const uuid = lookCameraUuid();
	for (const instance of instances) {
		const setters = instance.def?.live;
		if (!setters) continue;
		const own = uuid ? cameraLookEntry(uuid, instance.kind) : null;
		const mine = !!own && own.id === instance.id;
		for (const param of Object.keys(setters)) {
			const posed = mine ? liveLookValue(uuid, instance.kind, param) : undefined;
			const applied = instance.applied?.[param];
			if (posed === undefined && applied === undefined) continue; // the common case: nothing posed
			const value = posed ?? num(instance.params?.[param], NaN);
			if (!Number.isFinite(value) || value === applied) continue;
			try {
				setters[param](instance.object, value);
			} catch {}
			instance.applied ??= {};
			if (posed === undefined) delete instance.applied[param];
			else instance.applied[param] = value;
		}
	}
}
