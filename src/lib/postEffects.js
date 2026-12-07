import {
	BlendFunction,
	BloomEffect,
	BrightnessContrastEffect,
	ChromaticAberrationEffect,
	DepthOfFieldEffect,
	DotScreenEffect,
	Effect,
	EffectPass,
	HueSaturationEffect,
	KernelSize,
	LUT3DEffect,
	LUTCubeLoader,
	LookupTexture,
	NoiseEffect,
	PixelationEffect,
	SMAAEffect,
	SMAAPreset,
	ScanlineEffect,
	ToneMappingEffect,
	ToneMappingMode,
	VignetteEffect,
	VignetteTechnique
} from 'postprocessing';
import { registerPostEffect, postEffectDef, planPostStack, postStackFor } from './scenePost';
import { Uniform } from 'three';
import { lutAffine } from './xrLookCore.js';
// 98 P4: lens flare, god rays, volumetric fog (registered by side effect, own passes each)
import { currentFinishTier } from './post/finishEffects.js';
import { scaleProEffects } from './post/proPresetsCore.js';
import { aoTierSettings } from './post/finishCore.js';
// 77 L1: the film look — the lens on the camera you look through, its focus pull, the matte,
// and the look params a sequencer property track may pose (lookProps)
import { dofFromLens, easeFocus, framingAspect, lensOf } from './filmLookCore';
import { desiredFocus, lookCameraMarker, lookCameraUuid } from './filmLook';
import { LIVE_LOOK, liveLookActive, liveLookValue, setLookResolver } from './lookProps';
// L5: a LUT is an Explorer ASSET, so it must ride the content-hash push/pull or a
// peer (and every late joiner) grades with a missing texture — golden rule 9.
import { itemByHash, itemBlob, explorerItems } from './explorer';
import { requestAsset } from './assetShare';
import { get, writable } from 'svelte/store';
import { isLocked } from '../stores/sceneStore';
import { TRAAPass } from './post/traaPass.js';
import { traaActive } from './post/traaCore.js';
import { fixHalfResTargets } from './n8aoHalfRes.js';

// 102-boot-diet-2 (Row 2): N8AO (~75 KB gz, most of it an inlined noise texture) loads ON DEMAND -- it was on
// the boot of both pages, and a phone (shaded by default), a player with AO off and every page before its post
// warm-up never draws it. `n8aoReady` flips when it lands; Outline puts it in the stack signature, so the chain
// recompiles once with the AO pass. `loadN8ao()` is what Outline calls as soon as the WARMED stack would hold AO
// (the warm-up already keeps the first 10 frames without post), and the AO entry's `make` calls it too.
/** @type {any} */
let N8AOPostPass = null;

/** @type {Promise<any> | null} */
let n8aoLoading = null;
/** true once the N8AO pass class is loaded */
export const n8aoReady = writable(false);
/** start (or join) the N8AO load; a failure is logged and retried on the next ask */
export function loadN8ao() {
	if (N8AOPostPass) return Promise.resolve(N8AOPostPass);
	// @ts-ignore - n8ao ships no bundled type declarations
	n8aoLoading ??= import('n8ao').then(
		(m) => {
			N8AOPostPass = m.N8AOPostPass;
			n8aoReady.set(true);
			return N8AOPostPass;
		},
		(error) => {
			n8aoLoading = null;
			console.warn('[post] could not load ambient occlusion', error);
			throw error;
		}
	);
	return n8aoLoading;
}

// L1 — the built-in post effects and the COMPILER.
//
// Split from `scenePost.js` on purpose: everything that touches `postprocessing`
// or `n8ao` lives here, so the store + planner stay a pure leaf reachable from
// peerHandler/sessions, and the merge rule can be tested with no GL context.
// `Outline.svelte` is the only consumer — it owns the composer.

/**
 * Build the real passes for an effective stack.
 *
 * The grouping decision is `planPostStack`'s (see the merge rule there); this
 * function only instantiates. Each merge group of `Effect`s becomes ONE
 * `EffectPass`; each `Pass` entry becomes itself.
 *
 * @param {any[]} entries the EFFECTIVE stack (already filtered by view mode)
 * @param {{scene: any, camera: any, width: number, height: number, dpr: number, prefs?: any}} ctx
 * @returns {{passes: any[], instances: {kind: string, id: string, object: any, def: any, isPass: boolean}[], skipped: any[], plan: any[]}}
 */
export function compilePostStack(entries, ctx) {
	// 98 P5: the scene keeps ONE look; THIS device builds its tier's share of it (a headset leaves
	// fog, god rays and lens flare out — they stay in the document for everyone else)
	const { groups, skipped } = planPostStack(scaleProEffects(entries, currentFinishTier()));
	/** @type {any[]} */
	const passes = [];
	/** @type {any[]} */
	const instances = [];
	/** @type {any[]} */
	const plan = [];
	for (const group of groups) {
		/** @type {any[]} */
		const made = [];
		for (const entry of group.entries) {
			const def = postEffectDef(entry.kind);
			if (!def) continue;
			let object = null;
			try {
				object = def.make(entry.params ?? {}, ctx);
			} catch (error) {
				// one bad effect must not take the whole viewport down — the rest of
				// the chain still compiles and the scene still renders
				console.warn('post effect failed to build: ' + entry.kind, error);
				continue;
			}
			if (!object) continue;
			made.push(object);
			// the entry's PARAMS ride along: `applyLocal` needs them to know whether
			// this author pinned a value the local pref would otherwise override (L4)
			instances.push({
				kind: entry.kind,
				id: entry.id,
				object,
				def,
				params: entry.params ?? {},
				isPass: !!def.isPass
			});
		}
		if (!made.length) continue;
		if (group.type === 'pass') {
			passes.push(made[0]);
			plan.push({ type: 'pass', kinds: group.entries.map((/** @type {any} */ e) => e.kind) });
		} else {
			// THE MERGE: one EffectPass for the whole consecutive run of Effects.
			//
			// Guarded for the same reason `make` is, and #20 P6 is why it needed to be: a
			// `make` that RETURNS successfully can still return something that is not an
			// Effect (a module author's honest mistake — an object literal, a Material, a
			// promise), and postprocessing only finds out inside the EffectPass
			// constructor. Unguarded, that throw escapes into Outline's $effect and takes
			// the whole viewport down for one bad entry, which is exactly the outcome the
			// `make` guard exists to prevent.
			try {
				passes.push(new EffectPass(ctx.camera, ...made));
				plan.push({ type: 'effects', kinds: group.entries.map((/** @type {any} */ e) => e.kind) });
			} catch (error) {
				console.warn(
					'post effect group failed to build a pass: ' +
						group.entries.map((/** @type {any} */ e) => e.kind).join(', '),
					error
				);
				// drop the instances this group contributed — nothing owns them now, and
				// leaving them in would have `disposePostStack` free objects the composer
				// never took
				for (const object of made) {
					const at = instances.findIndex((entry) => entry.object === object);
					if (at >= 0) instances.splice(at, 1);
				}
				for (const entry of group.entries) skipped.push(entry);
			}
		}
	}
	return { passes, instances, skipped, plan };
}

/** Free everything a previous compile made. postprocessing does NOT dispose a
 * pass when the composer drops it. @param {any[]} passes @param {any[]} instances */
export function disposePostStack(passes, instances) {
	for (const instance of instances ?? []) {
		try {
			if (instance.def?.dispose) instance.def.dispose(instance.object);
			else instance.object?.dispose?.();
		} catch {}
	}
	for (const pass of passes ?? []) {
		try {
			// an EffectPass owns the merged shader; its Effects were disposed above
			pass?.dispose?.();
		} catch {}
	}
}

// ---- built-ins -------------------------------------------------------------

// AO is the FIRST and, in L1, the only entry — the plumbing is provable before
// any new effect exists. Its defaults are the exact numbers Outline.svelte
// hardcoded before the stack existed (aoRadius 1.5 / intensity 2.5 /
// distanceFalloff 1.0), which is what makes the legacy 'shaded-ao' view mode
// byte-compatible with today's chain.
registerPostEffect('ao', {
	label: 'Ambient occlusion',
	group: 'ao',
	// N8AO is a Pass, not an Effect, so it BREAKS a merge run — the one fact the
	// planner needs and the reason `isPass` is part of the registry contract.
	isPass: true,
	params: [
		{ key: 'aoRadius', label: 'Radius', min: 0.05, max: 10, step: 0.05, decimals: 2, default: 1.5,
			hint: 'How far a surface looks for occluders, in world units.' },
		{ key: 'intensity', label: 'Intensity', min: 0, max: 10, step: 0.1, decimals: 2, default: 2.5 },
		{ key: 'distanceFalloff', label: 'Falloff', min: 0, max: 5, step: 0.05, decimals: 2, default: 1.0 },
		// L4: quality and half-resolution have never had a UI. They default to
		// 'auto', which is the pre-L4 behaviour exactly — follow this VIEWER's
		// shadow-quality pref — so a scene that does not pin them behaves as before
		// and each viewer keeps their own performance trade-off. Pinning them makes
		// the look deterministic across the session, which is what an author wants
		// when AO is doing real work in the image.
		{ key: 'quality', label: 'Quality', type: 'select', default: 'auto',
			hint: 'Auto follows this device’s shadow-quality setting.',
			options: [
				{ value: 'auto', label: 'Auto (follow device)' },
				{ value: 'low', label: 'Low' },
				{ value: 'medium', label: 'Medium' },
				{ value: 'high', label: 'High' }
			] },
		{ key: 'halfRes', label: 'Half resolution', type: 'select', default: 'auto',
			hint: 'Renders AO at half size — much cheaper, slightly softer.',
			options: [
				{ value: 'auto', label: 'Auto (follow device)' },
				{ value: 'on', label: 'On' },
				{ value: 'off', label: 'Off' }
			] }
	],
	make: (params, ctx) => {
		// not loaded yet: build the rest of the chain now; n8aoReady rebuilds it with AO when the chunk lands
		if (!N8AOPostPass) {
			void loadN8ao().catch(() => {});
			return null;
		}
		const pass = fixHalfResTargets(new N8AOPostPass(ctx.scene, ctx.camera, ctx.width, ctx.height));
		pass.configuration.aoRadius = num(params.aoRadius, 1.5);
		pass.configuration.intensity = num(params.intensity, 2.5);
		pass.configuration.distanceFalloff = num(params.distanceFalloff, 1.0);
		// B2/HiDPI: the pass must be sized to the PHYSICAL drawing buffer, which the
		// ctx carries — the logical CSS size under-sizes the buffer and its output is
		// upsampled into a "ghost" of the shading offset from the objects
		pass.setSize(Math.round(ctx.width * ctx.dpr), Math.round(ctx.height * ctx.dpr));
		applyAoQuality(pass, params, ctx.prefs ?? {});
		return pass;
	},
	// third-party passes keep their OWN camera reference, outside the sweep
	// composer.setMainCamera does over `pass.mainCamera` (the 16-P5 lesson)
	retarget: (pass, camera) => {
		pass.camera = camera;
	},
	resize: (pass, width, height, dpr) => {
		pass.setSize(Math.round(width * dpr), Math.round(height * dpr));
	},
	// the local perf knob (shadowQuality) still applies LIVE without a rebuild —
	// but only for whichever of the two params is left on 'auto'
	applyLocal: (/** @type {any} */ pass, /** @type {any} */ prefs, /** @type {any} */ params) =>
		applyAoQuality(pass, params ?? {}, prefs ?? {})
});

/**
 * Resolve AO's two performance params against the viewer's own pref.
 *
 * 'auto' reproduces the pre-L4 mapping EXACTLY (halfRes on for anything below
 * high; quality mirrored from shadowQuality), which is what keeps a scene that
 * never touches these rows rendering as it did.
 * @param {any} pass @param {any} params @param {any} prefs
 */
function applyAoQuality(pass, params, prefs) {
	const q = prefs?.shadowQuality;
	const quality = params?.quality && params.quality !== 'auto' ? params.quality : q;
	const half = params?.halfRes;
	// 98 P3: 'auto' follows the device TIER too — a phone is always half res + a lighter denoise
	const tier = aoTierSettings(currentFinishTier(), q);
	pass.configuration.halfRes = half === 'on' ? true : half === 'off' ? false : tier.halfRes;
	if (pass.configuration.denoiseSamples !== tier.denoiseSamples) pass.configuration.denoiseSamples = tier.denoiseSamples;
	if (pass.configuration.denoiseRadius !== tier.denoiseRadius) pass.configuration.denoiseRadius = tier.denoiseRadius;
	if (pass.setQualityMode)
		pass.setQualityMode(quality === 'high' ? 'High' : quality === 'medium' ? 'Medium' : 'Low');
}

// L4 — TONE MAPPING. It lands here rather than with the rest of the grading set
// because it is half of the reconciliation story: the renderer applies
// ACESFilmic + environment's exposure by default, so a ToneMapping entry in the
// stack would map an already-mapped image. `ownsToneMapping` is what
// Outline.svelte reports through environment's registerToneMappingOwner, which
// switches the renderer to NoToneMapping while this entry is live.
registerPostEffect('tonemapping', {
	label: 'Tone mapping',
	group: 'grading',
	ownsToneMapping: true,
	params: [
		{ key: 'mode', label: 'Curve', type: 'select', default: 'AGX',
			hint: 'Replaces the renderer’s own ACES Filmic mapping while this effect is in the stack.',
			options: [
				{ value: 'AGX', label: 'AgX' },
				{ value: 'ACES_FILMIC', label: 'ACES Filmic' },
				{ value: 'NEUTRAL', label: 'Neutral' },
				{ value: 'REINHARD', label: 'Reinhard' },
				{ value: 'REINHARD2', label: 'Reinhard 2' },
				{ value: 'CINEON', label: 'Cineon' },
				{ value: 'UNCHARTED2', label: 'Uncharted 2' },
				{ value: 'LINEAR', label: 'Linear (none)' }
			] },
		{ key: 'whitePoint', label: 'White point', min: 0.1, max: 32, step: 0.1, decimals: 2, default: 4 },
		{ key: 'middleGrey', label: 'Middle grey', min: 0.01, max: 2, step: 0.01, decimals: 2, default: 0.6 }
	],
	make: (params) =>
		new ToneMappingEffect({
			mode: /** @type {any} */ (ToneMappingMode)[params.mode] ?? ToneMappingMode.AGX,
			whitePoint: num(params.whitePoint, 4),
			middleGrey: num(params.middleGrey, 0.6)
		})
});

/** @param {any} value @param {number} fallback */
function num(value, fallback) {
	const n = Number(value);
	return Number.isFinite(n) ? n : fallback;
}

// ---- L5: colour grading ----------------------------------------------------

registerPostEffect('huesaturation', {
	label: 'Hue / saturation',
	group: 'grading',
	params: [
		{ key: 'hue', label: 'Hue', min: -Math.PI, max: Math.PI, step: 0.01, decimals: 3, default: 0,
			hint: 'Rotates every colour around the wheel, in radians.' },
		{ key: 'saturation', label: 'Saturation', min: -1, max: 1, step: 0.01, decimals: 2, default: 0 }
	],
	make: (params) =>
		new HueSaturationEffect({ hue: num(params.hue, 0), saturation: num(params.saturation, 0) })
});

registerPostEffect('brightnesscontrast', {
	label: 'Brightness / contrast',
	group: 'grading',
	params: [
		{ key: 'brightness', label: 'Brightness', min: -1, max: 1, step: 0.01, decimals: 2, default: 0 },
		{ key: 'contrast', label: 'Contrast', min: -1, max: 1, step: 0.01, decimals: 2, default: 0 }
	],
	make: (params) =>
		new BrightnessContrastEffect({
			brightness: num(params.brightness, 0),
			contrast: num(params.contrast, 0)
		})
});

/**
 * A 3D LUT from an Explorer asset — the standard grading interchange.
 *
 * `make` is SYNCHRONOUS (the compiler cannot await one effect without stalling the
 * whole chain), so it returns the effect with a NEUTRAL identity LUT and swaps the
 * real one in when the bytes arrive. The frame is correct-but-ungraded for a beat
 * instead of the viewport dropping a pass.
 *
 * The asset is addressed by content HASH, never by item id: ids are local to one
 * device's Explorer. If the hash is not in our library we ask the mesh for it
 * (`requestAsset`, golden rule 9) — without that a peer, and every late joiner,
 * would grade with a missing texture. The pull lands the file in their 'Shared'
 * folder and the next rebuild picks it up.
 */
registerPostEffect('lut', {
	label: 'LUT (colour grade)',
	group: 'grading',
	params: [
		{ key: 'lut', label: 'LUT file', type: 'asset', default: '',
			hint: 'A .cube LUT or a strip image from the Explorer. Shared with peers automatically.' },
		{ key: 'tetrahedral', label: 'Smooth interpolation', type: 'bool', default: false,
			hint: 'Tetrahedral sampling — slower, avoids banding on small LUTs.' }
	],
	make: (params) => {
		// 16 is a neutral identity: it changes nothing until the real LUT lands
		const effect = new LUT3DEffect(LookupTexture.createNeutral(16), {
			tetrahedralInterpolation: !!params.tetrahedral
		});
		loadLutInto(effect, String(params.lut ?? ''));
		return effect;
	},
	dispose: (effect) => {
		try {
			effect.__lutWatch?.(); // stop watching for a pull that will never land now
			effect.lut?.dispose?.();
		} catch {}
		effect.dispose?.();
	}
});

/** Read a library item as a LookupTexture (.cube, or a strip image); throws on a bad file. @param {any} item @returns {Promise<any>} */
async function readLutTexture(item) {
	const blob = await itemBlob(item.id);
	if (!blob) return null;
	const name = String(item.name ?? '').toLowerCase();
	if (name.endsWith('.cube')) return new LUTCubeLoader().parse(await blob.text());
	// a STRIP image, the other common form. LookupTexture.from unfolds the
	// strip itself, but its wide-image path tests `image instanceof Image`, so
	// it needs a real <img> — a canvas or an ImageBitmap silently takes the
	// raw-data branch and comes out wrong.
	const url = URL.createObjectURL(blob);
	try {
		const image = new Image();
		await new Promise((resolve, reject) => {
			image.onload = resolve;
			image.onerror = reject;
			image.src = url;
		});
		return LookupTexture.from(/** @type {any} */ ({ image }));
	} finally {
		URL.revokeObjectURL(url);
	}
}

/**
 * 72 LK3: a LUT's affine fit for the headset's look (xrLookCore), or null when the bytes are not here.
 * @param {string} hash @returns {Promise<number[] | null>}
 */
export async function lutTableOf(hash) {
	const item = itemByHash(hash);
	if (!item) return null;
	const texture = await readLutTexture(item);
	const image = texture?.image;
	if (!image?.data || !image.width) return null;
	const size = image.width;
	const fit = lutAffine(image.data, size, Math.round(image.data.length / size ** 3));
	texture.dispose?.();
	return fit;
}

/**
 * Resolve a LUT hash to a texture and hand it to a live effect.
 *
 * The WAIT is the load-bearing part. A peer receiving a stack that grades through
 * a LUT usually has no bytes for that hash, so it asks the mesh — but the pull is
 * asynchronous and, critically, arriving bytes do NOT change the stack, so nothing
 * rebuilds the chain and no second attempt would ever happen. Without watching the
 * library, that peer grades through the neutral identity LUT forever while its
 * stack looks perfectly correct. So: request, then watch `explorerItems` until the
 * hash appears, and unsubscribe on dispose.
 * @param {any} effect @param {string} hash
 */
async function loadLutInto(effect, hash) {
	if (!hash) return;
	const item = itemByHash(hash);
	if (!item) {
		requestAsset(hash);
		effect.__lutWatch?.();
		effect.__lutWatch = explorerItems.subscribe(() => {
			if (!itemByHash(hash)) return;
			effect.__lutWatch?.();
			effect.__lutWatch = null;
			loadLutInto(effect, hash);
		});
		return;
	}
	try {
		const texture = await readLutTexture(item);
		if (!texture) return;
		const previous = effect.lut;
		effect.lut = texture;
		previous?.dispose?.();
	} catch (error) {
		console.warn('LUT failed to load: ' + hash, error);
	}
}

// ---- L5: camera FX ---------------------------------------------------------

registerPostEffect('bloom', {
	label: 'Bloom',
	group: 'camera',
	params: [
		{ key: 'intensity', label: 'Intensity', min: 0, max: 10, step: 0.05, decimals: 2, default: 1 },
		{ key: 'luminanceThreshold', label: 'Threshold', min: 0, max: 1, step: 0.01, decimals: 2, default: 0.9,
			hint: 'Only pixels brighter than this bloom.' },
		{ key: 'luminanceSmoothing', label: 'Smoothing', min: 0, max: 1, step: 0.01, decimals: 2, default: 0.025 },
		{ key: 'radius', label: 'Radius', min: 0, max: 1, step: 0.01, decimals: 2, default: 0.85 }
	],
	make: (params) =>
		new BloomEffect({
			intensity: num(params.intensity, 1),
			luminanceThreshold: num(params.luminanceThreshold, 0.9),
			luminanceSmoothing: num(params.luminanceSmoothing, 0.025),
			radius: num(params.radius, 0.85),
			mipmapBlur: true,
			kernelSize: KernelSize.LARGE
		})
});

// 68 V8 + 77 L1: DEPTH OF FIELD. With `source: camera` the focus distance and the f-number come
// from the camera you are looking through (`userData.camera.focus` / `.aperture` — what Film's
// focus pull and aperture record as prop tracks, so a take plays its pull back); a camera with
// neither falls back to the manual values. 77 L1 adds the camera's FOCUS TARGET (an object, or
// a tapped point on one — followed every frame, measured along the view axis) and its PULL
// TIME (a change of focus eases in diopters instead of cutting). Read per frame in `tick`,
// never through a rebuild. Off in VR by construction: the composer does not run in XR.
export { dofFromLens };

registerPostEffect('dof', {
	label: 'Depth of field',
	group: 'camera',
	params: [
		{ key: 'source', label: 'Focus from', type: 'select', default: 'camera',
			options: [
				{ value: 'camera', label: 'The camera (focus target, Film focus pull)' },
				{ value: 'manual', label: 'These values' }
			],
			hint: 'A camera with a focus target, distance or aperture carries its own; otherwise the values below.' },
		{ key: 'focusDistance', label: 'Focus distance', min: 0.1, max: 200, step: 0.1, decimals: 1, default: 10 },
		{ key: 'aperture', label: 'Aperture (f/)', min: 0.7, max: 32, step: 0.1, decimals: 1, default: 2.8,
			hint: 'Lower = more blur and a thinner sharp zone.' }
	],
	make: (params, ctx) => {
		const lens = dofFromLens(num(params.focusDistance, 10), num(params.aperture, 2.8));
		const effect = new DepthOfFieldEffect(ctx.camera, { focusDistance: lens.focusDistance, focusRange: lens.focusRange, bokehScale: lens.bokehScale });
		/** @type {any} */ (effect).__dofParams = params;
		/** @type {any} */ (effect).__focusNow = NaN;
		return effect;
	},
	tick: (effect, delta) => {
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
});

// 77 L1: the LETTERBOX MATTE, rendered INTO the frame (the 16-P5 framing guide is a DOM mask
// over the canvas, so a capture or an export never carried it). In a camera's own look it is
// per camera = per shot, and switching shots switches it. `aspect` and `opacity` are live
// uniforms, so a property track can open the matte without a chain rebuild.
const LETTERBOX_GLSL = `
uniform float matte;
uniform float framing;
uniform float matteOpacity;
void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
	// the picture = the camera's framing (centred in the canvas) cut to the matte (filmLookCore.matteBars)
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

registerPostEffect('letterbox', {
	label: 'Letterbox',
	group: 'camera',
	params: [
		{ key: 'aspect', label: 'Aspect (:1)', min: 0.5, max: 4, step: 0.01, decimals: 2, default: 2.39,
			hint: 'The picture inside the bars: 2.39 = scope, 1.85 = flat, 1.33 = 4:3 pillars.' },
		{ key: 'opacity', label: 'Opacity', min: 0, max: 1, step: 0.01, decimals: 2, default: 1 }
	],
	make: (params) =>
		new Effect('LetterboxEffect', LETTERBOX_GLSL, {
			uniforms: new Map([
				['matte', new Uniform(num(params.aspect, 2.39))],
				['framing', new Uniform(0)],
				['matteOpacity', new Uniform(num(params.opacity, 1))]
			])
		}),
	// the framing of the camera on screen (16:9, 4:3 …), read per frame like the DOF lens
	tick: (effect) => {
		const framing = framingAspect(lookCameraMarker()?.userData?.camera?.aspect ?? '16:9'); // DEFAULT_CAMERA's framing
		const slot = effect.uniforms.get('framing');
		if (slot.value !== framing) slot.value = framing;
	}
});

registerPostEffect('vignette', {
	label: 'Vignette',
	group: 'camera',
	params: [
		{ key: 'offset', label: 'Offset', min: 0, max: 1, step: 0.01, decimals: 2, default: 0.5 },
		{ key: 'darkness', label: 'Darkness', min: 0, max: 1, step: 0.01, decimals: 2, default: 0.5 },
		{ key: 'technique', label: 'Falloff', type: 'select', default: 'DEFAULT',
			options: [
				{ value: 'DEFAULT', label: 'Default' },
				{ value: 'ESKIL', label: 'Eskil' }
			] }
	],
	make: (params) =>
		new VignetteEffect({
			offset: num(params.offset, 0.5),
			darkness: num(params.darkness, 0.5),
			technique:
				/** @type {any} */ (VignetteTechnique)[params.technique] ?? VignetteTechnique.DEFAULT
		})
});

registerPostEffect('grain', {
	label: 'Film grain',
	group: 'camera',
	params: [
		{ key: 'opacity', label: 'Amount', min: 0, max: 1, step: 0.01, decimals: 2, default: 0.25 },
		{ key: 'premultiply', label: 'Multiply with the image', type: 'bool', default: false,
			hint: 'On, grain follows the picture; off, it sits evenly over everything.' }
	],
	make: (params) => {
		const effect = new NoiseEffect({
			blendFunction: BlendFunction.SCREEN,
			premultiply: !!params.premultiply
		});
		// NoiseEffect has no amount of its own — the blend opacity IS the amount
		effect.blendMode.opacity.value = num(params.opacity, 0.25);
		return effect;
	}
});

registerPostEffect('chromaticaberration', {
	label: 'Chromatic aberration',
	group: 'camera',
	params: [
		{ key: 'offsetX', label: 'Offset X', min: 0, max: 0.02, step: 0.0002, decimals: 4, default: 0.001 },
		{ key: 'offsetY', label: 'Offset Y', min: 0, max: 0.02, step: 0.0002, decimals: 4, default: 0.0005 },
		{ key: 'radialModulation', label: 'Stronger at the edges', type: 'bool', default: false }
	],
	make: (params, ctx) => {
		const effect = new ChromaticAberrationEffect({
			radialModulation: !!params.radialModulation,
			modulationOffset: 0.15
		});
		// the ctor takes a Vector2 we would have to import THREE for; the live
		// uniform is the same thing and keeps this module three-free
		effect.offset.set(num(params.offsetX, 0.001), num(params.offsetY, 0.0005));
		return effect;
	}
});

registerPostEffect('pixelation', {
	label: 'Pixelation',
	group: 'camera',
	params: [
		{ key: 'granularity', label: 'Pixel size', min: 1, max: 60, step: 1, decimals: 0, default: 12 }
	],
	make: (params) => new PixelationEffect(num(params.granularity, 12))
});

registerPostEffect('scanlines', {
	label: 'Scanlines',
	group: 'camera',
	params: [
		{ key: 'density', label: 'Density', min: 0.1, max: 4, step: 0.05, decimals: 2, default: 1.25 },
		{ key: 'opacity', label: 'Amount', min: 0, max: 1, step: 0.01, decimals: 2, default: 0.5 },
		{ key: 'scrollSpeed', label: 'Scroll speed', min: 0, max: 2, step: 0.01, decimals: 2, default: 0 }
	],
	make: (params) => {
		const effect = new ScanlineEffect({ density: num(params.density, 1.25) });
		// scrollSpeed exists on the effect but not in its bundled option TYPES —
		// set it as a property rather than widening the ctor call
		/** @type {any} */ (effect).scrollSpeed = num(params.scrollSpeed, 0);
		effect.blendMode.opacity.value = num(params.opacity, 0.5);
		return effect;
	}
});

registerPostEffect('dotscreen', {
	label: 'Dot screen',
	group: 'stylize',
	params: [
		{ key: 'scale', label: 'Scale', min: 0.1, max: 8, step: 0.05, decimals: 2, default: 1 },
		{ key: 'angle', label: 'Angle', min: 0, max: Math.PI, step: 0.01, decimals: 3, default: Math.PI * 0.5 },
		{ key: 'opacity', label: 'Amount', min: 0, max: 1, step: 0.01, decimals: 2, default: 1 }
	],
	make: (params) => {
		const effect = new DotScreenEffect({
			scale: num(params.scale, 1),
			angle: num(params.angle, Math.PI * 0.5)
		});
		effect.blendMode.opacity.value = num(params.opacity, 1);
		return effect;
	}
});

// ---- L5: anti-aliasing -----------------------------------------------------

// It ships in the same drop as the stylize effects on purpose: posterise, dot
// screen and edge detect make aliasing far more visible than a shaded frame does,
// so the fix has to arrive with the thing that exposes the problem.
registerPostEffect('smaa', {
	label: 'Anti-aliasing (SMAA)',
	group: 'aa',
	// 98 P3: superseded by 'antialias' (one AA setting). Kept so every saved scene still renders; not offered
	// in the add menu any more.
	legacy: true,
	params: [
		{ key: 'preset', label: 'Quality', type: 'select', default: 'MEDIUM',
			options: [
				{ value: 'LOW', label: 'Low' },
				{ value: 'MEDIUM', label: 'Medium' },
				{ value: 'HIGH', label: 'High' },
				{ value: 'ULTRA', label: 'Ultra' }
			] }
	],
	make: (params) =>
		new SMAAEffect({ preset: /** @type {any} */ (SMAAPreset)[params.preset] ?? SMAAPreset.MEDIUM })
});

// ---- 98 P3: ONE anti-aliasing setting ---------------------------------------

// TRAA (temporal, with reprojection) or SMAA, in ONE entry — the author picks a method, not between two effects.
// Its own pass either way (`isPass`): TRAA is a Pass, and an SMAA in its own EffectPass can never meet another
// convolution effect in a merge run (the group-drop post-finish caught with chromatic aberration).
registerPostEffect('antialias', {
	label: 'Anti-aliasing',
	group: 'aa',
	isPass: true,
	params: [
		{ key: 'method', label: 'Method', type: 'select', default: 'traa',
			hint: 'TRAA blends frames for the smoothest edges; SMAA is single-frame (no trails on fast motion).',
			options: [
				{ value: 'traa', label: 'TRAA (temporal)' },
				{ value: 'smaa', label: 'SMAA' }
			] },
		{ key: 'quality', label: 'SMAA quality', type: 'select', default: 'MEDIUM',
			options: [
				{ value: 'LOW', label: 'Low' },
				{ value: 'MEDIUM', label: 'Medium' },
				{ value: 'HIGH', label: 'High' },
				{ value: 'ULTRA', label: 'Ultra' }
			] },
		{ key: 'inPlay', label: 'TRAA in Play', type: 'select', default: 'auto',
			hint: 'Auto keeps it on a computer and turns it off on a phone, where fast motion could leave trails.',
			options: [
				{ value: 'auto', label: 'Auto (per device)' },
				{ value: 'on', label: 'On' },
				{ value: 'off', label: 'Off' }
			] },
		{ key: 'blend', label: 'TRAA new-frame weight', min: 0.03, max: 0.5, step: 0.01, decimals: 2, default: 0.1,
			hint: 'Lower = smoother, higher = less trailing.' }
	],
	make: (params, ctx) => {
		if (params.method === 'smaa') {
			const pass = /** @type {any} */ (
				new EffectPass(ctx.camera, new SMAAEffect({ preset: /** @type {any} */ (SMAAPreset)[params.quality] ?? SMAAPreset.MEDIUM }))
			);
			pass.__aa = 'smaa';
			return pass;
		}
		const pass = /** @type {any} */ (new TRAAPass(ctx.scene, ctx.camera, { blend: num(params.blend, 0.1) }));
		pass.__aa = 'traa';
		pass.__inPlay = params.inPlay ?? 'auto';
		return pass;
	},
	retarget: (/** @type {any} */ pass, /** @type {any} */ camera) => {
		if (pass.__aa === 'traa') pass.setMainCamera(camera);
		else pass.mainCamera = camera;
	},
	// before the composer renders: decide on/off for this device + mode, and jitter the projection
	tick: (/** @type {any} */ pass) => {
		if (pass.__aa !== 'traa') return;
		pass.active = traaActive({ tier: currentFinishTier(), playing: get(isLocked) === true, inPlay: pass.__inPlay });
		pass.prepareFrame();
	}
});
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

/** test/debug: the film look as BUILT — the DOF lens, the matte, posed params @param {any[]} instances */
export function filmLookDebug(instances) {
	const find = (/** @type {string} */ kind) => instances.find((instance) => instance.kind === kind)?.object ?? null;
	const dof = find('dof');
	const matte = find('letterbox');
	const vignette = find('vignette');
	return {
		camera: lookCameraUuid(),
		dof: dof
			? { focusDistance: dof.cocMaterial.focusDistance, focusRange: dof.cocMaterial.focusRange, bokehScale: dof.bokehScale, focusNow: dof.__focusNow }
			: null,
		matte: matte ? { aspect: matte.uniforms.get('matte').value, framing: matte.uniforms.get('framing').value, opacity: matte.uniforms.get('matteOpacity').value } : null,
		vignette: vignette ? { darkness: vignette.darkness, offset: vignette.offset } : null,
		applied: instances.filter((instance) => instance.applied && Object.keys(instance.applied).length).map((instance) => ({ kind: instance.kind, applied: { ...instance.applied } }))
	};
}
