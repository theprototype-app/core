import * as THREE from 'three';
import { writable, get } from 'svelte/store';
import { objectsGroup, globalScene, globalRenderer, isLocked } from '../stores/sceneStore';
import { safeStorage } from './safeStorage';
import { qualityOverrides } from './qualityGovernor';
import { sceneLoad } from './sceneLoader';
import { markShadowsDirty, setShadowCubeBudget } from './render/shadowUpdates.js';

// Light parameter registry (phase 79): type-specific settings the Inspector
// renders (color/intensity/visible are common rows it already has). Values
// apply straight onto the light; replication rides the existing full-object
// resend (`object` + override), which three serializes shadows into.

/** @typedef {{key: string, label: string, kind: 'slider'|'int'|'angle'|'bool', min?: number, max?: number, step?: number}} LightParamSpec */

/** @type {Record<string, LightParamSpec[]>} */
export const LIGHT_PARAMS = {
	PointLight: [
		{ key: 'distance', label: 'Distance', kind: 'slider', min: 0, max: 100, step: 0.5 },
		{ key: 'decay', label: 'Decay', kind: 'slider', min: 0, max: 5, step: 0.05 }
	],
	SpotLight: [
		{ key: 'distance', label: 'Distance', kind: 'slider', min: 0, max: 100, step: 0.5 },
		{ key: 'decay', label: 'Decay', kind: 'slider', min: 0, max: 5, step: 0.05 },
		{ key: 'angle', label: 'Angle', kind: 'angle', min: 0.02, max: Math.PI / 2, step: 0.01 },
		{ key: 'penumbra', label: 'Penumbra', kind: 'slider', min: 0, max: 1, step: 0.02 }
	],
	RectAreaLight: [
		{ key: 'width', label: 'Width', kind: 'slider', min: 0.1, max: 20, step: 0.1 },
		{ key: 'height', label: 'Height', kind: 'slider', min: 0.1, max: 20, step: 0.1 }
	]
};

/** shadow-capable types get the shadow rows */
export const SHADOW_TYPES = ['DirectionalLight', 'SpotLight', 'PointLight'];
export const SHADOW_SIZES = [512, 1024, 2048];

// global shadow quality (quiz: off/low/med/high cap) — a LOCAL render preference.
// 'off' disables the renderer shadow map entirely (V-1 perf escape hatch).
const QUALITY_CAPS = { off: 512, low: 512, medium: 1024, high: 2048 };
export const shadowQuality = writable(
	typeof localStorage !== 'undefined'
		? safeStorage.getItem('shadowQuality') ?? 'high'
		: 'high'
);

/**
 * mac-shadow-cubes: shadowed POINT lights (six faces each) refreshed per frame while casters move, by Shadow detail.
 * High, the top level, refreshes every one (the brief's "all on Ultra"); the rest keep their last map a frame or
 * two and catch up oldest first. Static scenes draw no shadow map at all whatever the level (render/shadowUpdates.js).
 */
export const SHADOW_CUBE_BUDGET = Object.freeze({ off: 1, low: 1, medium: 2, high: Infinity });

// the whole-world changes: every shadowed light redraws once (./render/shadowUpdates.js keeps the rest current)
shadowQuality.subscribe((q) => {
	setShadowCubeBudget(SHADOW_CUBE_BUDGET[/** @type {'off'|'low'|'medium'|'high'} */ (q)] ?? Infinity);
	markShadowsDirty('shadow detail');
});
qualityOverrides.subscribe(() => markShadowsDirty('quality'));
isLocked.subscribe(() => markShadowsDirty('play'));
let loadingScene = false;
sceneLoad.subscribe((job) => {
	if (!!job === loadingScene) return;
	loadingScene = !!job;
	markShadowsDirty('scene load');
});

/** the size a light's shadow map actually uses under the global cap
 * @param {number} wanted */
export function cappedShadowSize(wanted) {
	const cap = QUALITY_CAPS[/** @type {'off'|'low'|'medium'|'high'} */ (get(shadowQuality))] ?? 2048;
	return Math.min(wanted || 1024, cap);
}

/** re-apply the cap to every shadow-casting light (on quality change) —
 * walks both objectsGroup and the scene-root environment rig, and toggles the
 * renderer's shadow map on the 'off' setting */
/**
 * Are shadows off on THIS device right now: the user's saved 'off', or 26-D's quality
 * governor holding its shadows step (a local override that never writes the preference).
 * The ONE read every place that sets `renderer.shadowMap.enabled` must use — the first
 * version of the override was undone within a frame by environment.applyEnvironment, which
 * re-asserted the saved preference on every apply.
 */
export function shadowsDisabled() {
	return get(shadowQuality) === 'off' || get(qualityOverrides).shadowsOff || get(sceneShadowsOff);
}

/** 106 S1: the SCENE asks for no shadows (Configure Scene ▸ Lights ▸ Shadow quality: Off). environment.js
 * writes it from the scene's shadowLevel (this module cannot import environment: environment imports it). */
export const sceneShadowsOff = writable(false);

/** 106 S2: the drawn shadow level wants contact shadows on THIS device (shadowLevels.js writes it once the kind is
 * registered; Outline.svelte prepends the local entry to the post stack). Never saved, never sent. */
export const contactShadowsWanted = writable(false);

/** 106 S2b: THIS DEVICE's Contact shadows switch (Preview ▸ Look): 'auto' | 'on' | 'off'. Kept in safeStorage only:
 * never in the scene, never on the wire. The rule is shadowLevelParams.contactShadowsOn (lazy). */
export const contactShadowsMode = writable(asContactMode(safeStorage.getItem('contactShadows')));
contactShadowsMode.subscribe((m) => {
	if (safeStorage.getItem('contactShadows') !== asContactMode(m)) safeStorage.setItem('contactShadows', asContactMode(m));
});
/** @param {any} v @returns {'auto'|'on'|'off'} */
export function asContactMode(v) {
	return v === 'on' || v === 'off' ? v : 'auto';
}

/** 106 S2c: the resolution the contact pass draws at (1 = per pixel, 0.5 = half; shadowLevels.js writes it by tier). Never saved. */
export const contactShadowsRes = writable(/** @type {1 | 0.5} */ (1));

/** 106 S2b: the lazy cost meter's frame seam around the composer's render (Outline.svelte; null = no meter). */
export const contactFrameProbe = { on: /** @type {null | { begin: (r: any) => void, end: (drawn: boolean) => void }} */ (null) };

export function applyShadowQualityCap() {
	const off = shadowsDisabled();
	/** @type {any} */
	const renderer = get(globalRenderer);
	if (renderer?.shadowMap) {
		if (renderer.shadowMap.enabled === off) {
			renderer.shadowMap.enabled = !off;
			renderer.shadowMap.needsUpdate = true;
		}
	}
	const apply = (/** @type {any} */ node) => {
		if (!node.isLight || !node.shadow) return;
		const wanted = node.userData.shadowMapSize ?? node.shadow.mapSize.x;
		const size = cappedShadowSize(wanted);
		if (node.shadow.mapSize.x !== size) {
			node.shadow.mapSize.set(size, size);
			node.shadow.map?.dispose();
			node.shadow.map = null;
		}
	};
	get(objectsGroup)?.traverse(apply);
	get(globalScene)?.getObjectByName('environment-root')?.traverse(apply);
	// the shadow catcher's visibility depends on this pref — dynamic import
	// keeps the module graph acyclic (environment imports lightParams)
	import('./environment').then((m) => m.applyEnvironment());
}

/** shadow -> its authored softness (`own`) while a shadow level (shadows/shadowLevels.js) draws it with `wrote`. Another
 * number in it is a new authored one. @type {WeakMap<any, { own: number, wrote: number }>} */
export const radiusBack = new WeakMap();
/** the softness the maker set, whatever a level draws @param {any} shadow @returns {number} */
export function authoredRadius(shadow) {
	const back = radiusBack.get(shadow);
	return back && shadow.radius === back.wrote ? back.own : shadow.radius;
}
/** Set it (the panel, an undo, another person's change); a level goes on drawing its own. @param {any} shadow @param {number} radius */
export function setAuthoredRadius(shadow, radius) {
	const back = radiusBack.get(shadow);
	if (back) back.own = radius;
	shadow.radius = back ? back.wrote : radius;
}

/** set a light's WANTED shadow map size (the cap may reduce it locally)
 * @param {any} light @param {number} size */
export function setShadowMapSize(light, size) {
	light.userData.shadowMapSize = size; // rides toJSON → peers keep the wish
	const applied = cappedShadowSize(size);
	light.shadow.mapSize.set(applied, applied);
	light.shadow.map?.dispose();
	light.shadow.map = null;
}

/**
 * 24-E1: ROTATION DRIVES DIRECTION (Blender sun/spot, Unity, Unreal, Godot). A
 * directional, spot or rectarea light shines along its local -Z, exactly like a camera —
 * `Object3D.lookAt` special-cases `isLight` for this — and `lightHelpers` places
 * `light.target` along that forward every frame, so the rotate gizmo, the Inspector's
 * rotation rows and this one-shot all aim the same way and shadows follow. "Aim at" is
 * therefore a WRITE to the rotation (the Maya "aim constraint, then bake" habit),
 * nothing runs per frame against the user's rotation.
 * @param {any} light @param {number[] | THREE.Vector3} point world point
 * @returns {boolean} whether anything changed
 */
export function aimLight(light, point) {
	if (!light?.isDirectionalLight && !light?.isSpotLight && !light?.isRectAreaLight) return false;
	const target = Array.isArray(point) ? new THREE.Vector3().fromArray(point) : point.clone();
	const before = light.quaternion.clone();
	light.updateMatrixWorld?.(true);
	light.lookAt(target);
	light.updateMatrixWorld?.(true);
	return !before.equals(light.quaternion);
}

let started = false;
export function startLightParams() {
	if (started || typeof window === 'undefined') return;
	started = true;
	shadowQuality.subscribe((value) => {
		safeStorage.setItem('shadowQuality', String(value));
		applyShadowQualityCap();
	});
	let lastShadowsOff = false;
	qualityOverrides.subscribe((o) => {
		if (o.shadowsOff === lastShadowsOff) return;
		lastShadowsOff = o.shadowsOff;
		applyShadowQualityCap();
	});
}

/**
 * A light as it goes on the wire. toJSON writes the stored matrix, which is only as new as the last drawn frame: a light
 * placed and set in one step went out at its old place, and stood apart from its lamp on every other screen.
 * @param {any} light
 */
export function lightElement(light) {
	if (light.matrixAutoUpdate) light.updateMatrix();
	return light.toJSON();
}
