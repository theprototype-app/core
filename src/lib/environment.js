import { basedOnOf, skyStarsOf, starField } from './envPresetCore.js'; // 78-int PL16
import { setPlayLookHandler } from './playLookHook.js';
import { sanitizeLooks, sanitizePayload, lookNameOf, stateFromLook, resolveLook, blendPayload, blendSecondsOf, MAX_LOOKS } from './tpenvCore.js'; // tpenv-v1
import * as THREE from 'three';
// 101 F3: tone curve + exposure go through the renderer seam's hooks
import { setToneMapping, setExposure } from './render/mainRenderer.js';
import { markShadowsDirty } from './render/shadowUpdates.js';
import { createSingletonSync, nextStamp } from './singletonSync.js'; // NET-08
import { sessionNow } from './sessionClock';
import { rainOf } from './weather/rainCore.js';
import { wet, driedOut } from './weather/wetGate.js';
import { writable, get } from 'svelte/store';
import { isLocked, globalScene, globalRenderer, objectsGroup, backgroundColor, passthroughActive, roomLook, skyOverRoom } from '../stores/sceneStore';
import { peers } from '../stores/appStore';
import { sceneRadius } from './sceneBounds';
import { fogFarFor, mergeFogPatch } from './fogReach';
// 102b-papercuts: distance + height fog (the height layer's chunk patch, fogShader.js, loads with the first height fog)
import { fogKindOf, fogDensityOf, heightFogParams, setHeightFog } from './fogModes.js';

/** 102b: the height-fog chunk patch is a lazy chunk; the first height fog installs it and recompiles what is live
 * @param {any} scene */
function ensureHeightFogShader(scene) {
	void import('./fogShader.js').then((m) => {
		if (!m.installHeightFog()) return;
		scene?.traverse?.((/** @type {any} */ o) => {
			for (const mat of Array.isArray(o.material) ? o.material : o.material ? [o.material] : []) mat.needsUpdate = true;
		});
	});
}
import { registerSystemGroup } from './moduleSDK';
import { cappedShadowSize, shadowsDisabled, sceneShadowsOff, contactShadowsMode } from './lightParams';
import { wireframeActive } from './viewMode';
import { idbGet, idbKeys, idbDelete } from './idb';
import { safeStorage } from './safeStorage';
import { sceneLodBias } from './lod';
// 37-hdri: the PURE half only (normalize/merge/rotate) — the loader is a registered layer below
import { mergeHdriPatch, rotateAboutY } from './hdri/hdriCore.js';
import { ENV_RIG_SUN } from './shadowFitCore.js';
// 106 S1: the scene's shadow quality (pure half; Soft / Far load lazily in ./shadows/shadowLevels.js). Only THIS
// module imports shadowLevelCore in the app, so it bundles into environment's chunk (a second importer, lazy or a
// debug row, splits it into its own boot chunk: +370 B measured); the row reads it through the re-export below.
import { shadowLevelOf, drawnShadowLevel, shadowTierOf } from './shadows/shadowLevelCore.js';
import { isHeadsetUA } from './hdri/hdriCore.js';
export { shadowLevelOf, drawnShadowLevel };
import { stormOf } from './storm/stormState.js';
import { withStorm } from './storm/stormHook.js'; // the storm itself is a lazy chunk
import { windOf } from './wind/windOf.js';
import { setSceneWind } from './wind/windField.js';
import { flashGuard } from './storm/flashGuard.js';
import { reducedFlash } from './motion';

// Environment v2 (phase 70). Everything environmental lives under ONE group at
// the scene root: `environment-root` — the preset rig (hemi+sun) plus any
// user-added environment lights. Nothing in it is part of objectsGroup, so it
// never leaks into GLTF saves or object sync. The whole environment state
// (preset | custom payload, exposure, extra lights) replicates through the
// existing `environment` message with a changedAt stamp: latest change wins.

export const ENVIRONMENT_PRESETS = {
	studio: {
		label: 'Studio',
		background: '#363b43',
		fog: null,
		hemi: { sky: '#ffffff', ground: '#4c525c', intensity: 1.1 },
		sun: { color: '#ffffff', intensity: 1.8, position: [6, 10, 4] },
		exposure: 1
	},
	daylight: {
		label: 'Daylight',
		background: '#8db8dd',
		fog: { color: '#a9c8e4', near: 60, far: 220 },
		hemi: { sky: '#cfe6ff', ground: '#8c8073', intensity: 1.3 },
		sun: { color: '#fff4dd', intensity: 2.4, position: [8, 14, 6] },
		exposure: 1.05
	},
	sunset: {
		label: 'Sunset',
		background: '#33202f',
		fog: { color: '#4a2c3f', near: 30, far: 140 },
		hemi: { sky: '#ff9d6b', ground: '#3a2b3d', intensity: 0.9 },
		sun: { color: '#ff7b3d', intensity: 1.8, position: [12, 4, -6] },
		exposure: 1.1
	},
	night: {
		label: 'Night',
		background: '#0b0e1a',
		fog: { color: '#0e1322', near: 25, far: 120 },
		hemi: { sky: '#33405e', ground: '#0c0f18', intensity: 0.55 },
		sun: { color: '#a9c0ff', intensity: 0.5, position: [-6, 12, -4] },
		exposure: 0.95
	},
	classic: {
		label: 'Classic',
		background: '#ffffff',
		fog: null,
		hemi: null, // rig off — the pre-rig look, bring your own lights
		sun: null,
		exposure: 1
	},
	// 37-hdri: the HDRI presets (static/hdri/, CC0 — hdri/catalog.js). The flat background/hemi
	// colours are the bake's band means (scripts/hdri-bake.cjs): what shows while the file loads
	// and what an older peer, which ignores `hdri`, renders. The rig sun sits where the sky's sun
	// is, so shadows agree with it; the hemi yields to the image-based light once that is ready.
	clearsky: {
		label: 'Clear sky',
		background: '#a6b1ca',
		fog: null,
		hemi: { sky: '#a1afd3', ground: '#737c95', intensity: 1.2 },
		sun: { color: '#fff3df', intensity: 1.3, position: [8.8, 11.9, 6] },
		exposure: 1,
		hdri: { src: 'bundled:clearsky' }
	},
	meadow: {
		label: 'Meadow',
		background: '#7993a2',
		fog: null,
		hemi: { sky: '#7a9bc2', ground: '#58623b', intensity: 1.2 },
		sun: { color: '#fff1d6', intensity: 1.3, position: [11.5, 7.2, 8.4] },
		exposure: 1,
		hdri: { src: 'bundled:meadow', intensity: 0.6 }
	},
	sunrise: {
		label: 'Sunrise',
		background: '#ccd0c5',
		fog: null,
		hemi: { sky: '#7a97bc', ground: '#594f24', intensity: 0.9 },
		sun: { color: '#ffc78a', intensity: 1.4, position: [12.9, 2.2, 9.2] },
		exposure: 1,
		hdri: { src: 'bundled:sunrise' }
	},
	starlight: {
		label: 'Starlight',
		background: '#0f121c',
		fog: null,
		hemi: { sky: '#33405e', ground: '#0c0f18', intensity: 0.5 },
		sun: { color: '#a9c0ff', intensity: 0.45, position: [-7.2, 13.6, -4.8] },
		exposure: 1,
		hdri: { src: 'bundled:starlight' }
	},
	// gaps-look-perf: stars all around and nothing else (no ground, no landscape): open walls of a ship or a
	// station show space. `stars` is additive like `gradient`: an older peer draws the plain dark colour.
	space: {
		label: 'Space',
		background: '#03040a',
		stars: true,
		fog: null,
		hemi: { sky: '#3a4668', ground: '#10131f', intensity: 0.45 },
		sun: { color: '#f4f7ff', intensity: 1.1, position: [9, 8, 6] },
		exposure: 1
	},
	photostudio: {
		label: 'Photo studio',
		background: '#3a3d42',
		gradient: { top: '#4a4e55', bottom: '#2a2c30' },
		fog: null,
		hemi: { sky: '#ffffff', ground: '#cac7c6', intensity: 1 },
		sun: { color: '#ffffff', intensity: 0.8, position: [-13.1, 4.1, -8.1] },
		exposure: 1,
		// an interior: as a sky it reads as a giant blurred wall, so it LIGHTS a plain backdrop
		// (the product-shot setup) — reflections still show the softboxes
		hdri: { src: 'bundled:photostudio', background: false }
	},
	// 98 P5 PRO PRESETS: the sky + light half of Product shot / Cinematic / Stylised. They live in this
	// ONE list (the 72 look presets) so every preset picker shows them; picking one also writes the
	// look (tone mapping, exposure, post effects) through post/proPresets.js as ONE undo step. `pro`
	// marks them. An older peer that does not know the key renders Studio (the normalize rule).
	product: {
		label: 'Product shot',
		pro: true,
		background: '#2e3136',
		gradient: { top: '#44484f', bottom: '#202226' },
		fog: null,
		hemi: { sky: '#ffffff', ground: '#c8c4c2', intensity: 0.9 },
		sun: { color: '#ffffff', intensity: 1.1, position: [-6, 9, 7] },
		exposure: 1,
		hdri: { src: 'bundled:photostudio', background: false }
	},
	cinematic: {
		label: 'Cinematic',
		pro: true,
		background: '#ccd0c5',
		fog: null,
		hemi: { sky: '#7a97bc', ground: '#594f24', intensity: 0.8 },
		sun: { color: '#ffc78a', intensity: 1.6, position: [12.9, 2.2, 9.2] },
		exposure: 1.05,
		hdri: { src: 'bundled:sunrise' }
	},
	stylised: {
		label: 'Stylised',
		pro: true,
		background: '#9cc8f0',
		gradient: { top: '#6fb2ef', bottom: '#d9ecfb' },
		fog: null,
		hemi: { sky: '#d6ecff', ground: '#9c8a6e', intensity: 1.4 },
		sun: { color: '#fff1d0', intensity: 2.2, position: [7, 12, 5] },
		exposure: 1.1
	}
};

/** name-indexable view of the presets @type {Record<string, any>} */
const PRESETS = ENVIRONMENT_PRESETS;

const DEFAULT_STATE = { preset: 'studio', exposure: 1, customPreset: null, lights: [], changedAt: 0 };

function persisted() {
	try {
		const raw = safeStorage.getItem('environment');
		if (raw) return { ...DEFAULT_STATE, ...JSON.parse(raw) };
	} catch {}
	return { ...DEFAULT_STATE };
}

/** @type {import('svelte/store').Writable<any>} preset|custom payload + exposure + extra lights */
export const environment = writable(
	typeof localStorage === 'undefined' ? { ...DEFAULT_STATE } : persisted()
);

/** saved custom presets from IndexedDB: [{name, payload}] */
export const envPresets = writable(/** @type {any[]} */ ([]));
/** peers' broadcast preset libraries (86): peerId -> [{name, payload}] */
export const peerEnvPresets = writable(/** @type {Record<string, any[]>} */ ({}));

export const ENV_ROOT = 'environment-root';
const RIG_HEMI = 'env-rig-hemi';
const RIG_SUN = ENV_RIG_SUN;
const CATCHER = 'env-shadow-catcher';
const GROUND = 'env-ground';
const RIM = 'env-ground-rim';
const EXTRA_PREFIX = 'env-extra-';
let userLightFactor = 1;

/** The payload the current state renders with @param {any=} state */
export function presetPayload(state) {
	state = state ?? get(environment);
	if (state.preset === 'custom' && state.customPreset) return state.customPreset;
	return PRESETS[state.preset] ?? ENVIRONMENT_PRESETS.studio;
}

/** @param {any} scene */
export function envRoot(scene) {
	let root = scene.getObjectByName(ENV_ROOT);
	if (!root) {
		root = new THREE.Group();
		root.name = ENV_ROOT;
		scene.add(root);
	}
	return root;
}

/** @param {any} scene @param {boolean} create */
function rigLights(scene, create) {
	const root = envRoot(scene);
	let hemi = scene.getObjectByName(RIG_HEMI);
	let sun = scene.getObjectByName(RIG_SUN);
	if (!hemi && create) {
		hemi = new THREE.HemisphereLight(0xffffff, 0x555b66, 1);
		hemi.name = RIG_HEMI;
		root.add(hemi);
	}
	if (!sun && create) {
		sun = new THREE.DirectionalLight(0xffffff, 1);
		sun.name = RIG_SUN;
		// the rig sun is the default shadow caster (V-1); bias values tuned to
		// avoid acne/peter-panning across the presets, map size under the cap
		sun.castShadow = true;
		sun.shadow.bias = -0.0002;
		sun.shadow.normalBias = 0.02;
		const size = cappedShadowSize(2048);
		sun.shadow.mapSize.set(size, size);
		root.add(sun);
	}
	return { hemi, sun };
}

/** The flat ShadowMaterial disc that catches the rig sun's shadows — the
 * infinite Grid is a shader and can't receive shadows. Lives in ENV_ROOT
 * (scene root) so it never enters GLTF sync. @param {any} scene @param {boolean} create */
function shadowCatcher(scene, create) {
	const root = envRoot(scene);
	let disc = scene.getObjectByName(CATCHER);
	if (!disc && create) {
		disc = new THREE.Mesh(
			new THREE.CircleGeometry(1, 48),
			// depthWrite:false keeps the flat disc OUT of the depth buffer that the
			// N8AO post-pass samples. Otherwise AO treats the scene-span disc (just
			// under the grid) as a solid occluding surface and paints it as a dark
			// circle at the scene centre on far dolly-out (the "far-zoom circle").
			// ShadowMaterial still receives + blends the sun's shadow without it.
			new THREE.ShadowMaterial({ opacity: 0.32, transparent: true, depthWrite: false })
		);
		disc.name = CATCHER;
		disc.rotation.x = -Math.PI / 2;
		disc.position.y = -0.001;
		disc.receiveShadow = true;
		root.add(disc);
	}
	return disc;
}

/**
 * 30 author-kit: a custom payload may carry two ADDITIVE sky fields, both absent on every
 * stock preset and every older save, so those render exactly as before:
 *   gradient: {top, bottom}  — a vertical background gradient. `background` stays a plain
 *     colour beside it (the `backgroundColor` store and an older peer, which ignores the
 *     gradient, read that one — authors set it to the horizon colour).
 *   ground: {color, roughness?, fade?} — a solid ground disc under the scene that RECEIVES the sun's
 *     shadows (so the ShadowMaterial catcher stands down while it shows). `fade` 0 to 1 (absent = 1): how
 *     much of its outer part runs out into the sky.
 * Both are read through these two normalizers only — a malformed value reads as absent.
 * @param {any} preset @returns {{top: string, bottom: string} | null} */
export function skyGradientOf(preset) {
	const g = preset?.gradient;
	return g && typeof g.top === 'string' && typeof g.bottom === 'string' ? { top: g.top, bottom: g.bottom } : null;
}

/** @param {any} preset @returns {{color: string, roughness: number, fade: number} | null} */
export function skyGroundOf(preset) {
	const g = preset?.ground;
	if (!g || typeof g.color !== 'string') return null;
	return { color: g.color, roughness: Number.isFinite(g.roughness) ? g.roughness : 1, fade: Number.isFinite(g.fade) ? Math.min(1, Math.max(0, g.fade)) : 1 };
}

export { skyStarsOf, starField };

/** the star map's width (an equirectangular picture: 2:1) */
const STAR_MAP_WIDTH = 2048;

/** @type {{key: string, texture: THREE.CanvasTexture, ctx: CanvasRenderingContext2D, layer: HTMLCanvasElement} | null}
 * the one star map: the stars are drawn once on a clear layer, and a new background colour (every step of a blend
 * between two looks) only repaints this same picture: no new canvas, no new texture */
let starsCache = null;

/** The stars alone, on a clear canvas. @param {number} w @param {number} h */
function starLayer(w, h) {
	const layer = document.createElement('canvas');
	layer.width = w;
	layer.height = h;
	const ctx = layer.getContext('2d');
	if (!ctx) return null;
	for (const star of starField()) {
		// a row near a pole covers little sky: widen the dot there so it still reads round
		const stretch = Math.min(12, 1 / Math.max(0.08, Math.sin(star.v * Math.PI)));
		const warm = star.tint > 0.85;
		const cool = star.tint < 0.25;
		ctx.fillStyle = `rgba(${warm ? 255 : cool ? 205 : 245}, ${warm ? 232 : cool ? 222 : 245}, ${warm ? 205 : 255}, ${star.light.toFixed(3)})`;
		ctx.beginPath();
		ctx.ellipse(star.u * w, star.v * h, star.size * stretch, star.size, 0, 0, Math.PI * 2);
		ctx.fill();
	}
	return layer;
}

/** Stars on the background colour as a sky that stays put when the camera turns. @param {string} background */
function starsTexture(background) {
	if (starsCache?.key === background) return starsCache.texture;
	if (typeof document === 'undefined') return null;
	if (!starsCache) {
		const canvas = document.createElement('canvas');
		const w = (canvas.width = STAR_MAP_WIDTH);
		const h = (canvas.height = STAR_MAP_WIDTH / 2);
		const ctx = canvas.getContext('2d');
		const layer = ctx && starLayer(w, h);
		if (!ctx || !layer) return null;
		const texture = new THREE.CanvasTexture(canvas);
		texture.colorSpace = THREE.SRGBColorSpace;
		texture.mapping = THREE.EquirectangularReflectionMapping;
		starsCache = { key: '', texture, ctx, layer };
	}
	const { ctx, layer, texture } = starsCache;
	ctx.fillStyle = background;
	ctx.fillRect(0, 0, layer.width, layer.height);
	ctx.drawImage(layer, 0, 0);
	texture.needsUpdate = true;
	starsCache.key = background;
	return texture;
}

/** Leaving a starry look frees the star map (it is drawn again when a starry look comes back). */
function dropStarsTexture() {
	starsCache?.texture.dispose();
	starsCache = null;
}

/** @type {{key: string, texture: THREE.CanvasTexture} | null} one cached gradient texture */
let gradientCache = null;

/** A 2x256 vertical gradient as a screen-filling background texture (three stretches a
 * plain texture background over the viewport). Cached by its two colours.
 * @param {{top: string, bottom: string}} gradient */
function gradientTexture(gradient) {
	const key = gradient.top + '|' + gradient.bottom;
	if (gradientCache?.key === key) return gradientCache.texture;
	if (typeof document === 'undefined') return null;
	const canvas = document.createElement('canvas');
	canvas.width = 2;
	canvas.height = 256;
	const ctx = canvas.getContext('2d');
	if (!ctx) return null;
	const fill = ctx.createLinearGradient(0, 0, 0, 256);
	fill.addColorStop(0, gradient.top);
	fill.addColorStop(1, gradient.bottom);
	ctx.fillStyle = fill;
	ctx.fillRect(0, 0, 2, 256);
	const texture = new THREE.CanvasTexture(canvas);
	texture.colorSpace = THREE.SRGBColorSpace;
	gradientCache?.texture.dispose();
	gradientCache = { key, texture };
	return texture;
}

/** @type {{key: string, texture: any} | null} */
let solidCache = null;
/** a 1x1 sRGB texture of one colour (a backdrop three DRAWS rather than clears) @param {any} color */
function solidBackdrop(color) {
	const key = color.getHexString();
	if (solidCache && solidCache.key === key) return solidCache.texture;
	const c = { r: 0, g: 0, b: 0 };
	color.getRGB(c, THREE.SRGBColorSpace);
	const texture = new THREE.DataTexture(new Uint8Array([Math.round(c.r * 255), Math.round(c.g * 255), Math.round(c.b * 255), 255]), 1, 1);
	texture.colorSpace = THREE.SRGBColorSpace;
	texture.needsUpdate = true;
	solidCache?.texture.dispose();
	solidCache = { key, texture };
	return texture;
}
/** @type {any} */
let dimTexture = null;
/** black at 60% — the AR room seen at 40% behind the scene (Film's "Dimmed" passthrough) */
function dimBackdrop() {
	if (!dimTexture) {
		dimTexture = new THREE.DataTexture(new Uint8Array([0, 0, 0, 153]), 1, 1);
		dimTexture.colorSpace = THREE.SRGBColorSpace;
		dimTexture.needsUpdate = true;
	}
	return dimTexture;
}

/** The solid ground disc (a scene-root mesh in ENV_ROOT, like the catcher, so it never
 * enters objectsGroup, sync or a save — the payload's `ground` field is what travels).
 * @param {any} scene @param {boolean} create */
function groundDisc(scene, create) {
	const root = envRoot(scene);
	let disc = scene.getObjectByName(GROUND);
	if (!disc && create) {
		disc = new THREE.Mesh(new THREE.CircleGeometry(1, 64), new THREE.MeshStandardMaterial({ color: '#808080', roughness: 1 }));
		disc.name = GROUND;
		disc.rotation.x = -Math.PI / 2;
		// under the catcher's plane and a hair under y = 0, so a floor authored AT 0 wins
		disc.position.y = -0.01;
		disc.receiveShadow = true;
		root.add(disc);
	}
	return disc;
}

const RIM_ROWS = 24;
/** How much of the ground is left at `q` of its radius, when it starts to go at `from`. Even as the eye sees it from
 * above (by 1 / q), and nothing is left a little before the edge. @param {number} q @param {number} from */
export function groundLeft(q, from) {
	const end = from + (1 - from) * 0.9;
	const x = Math.min(1, Math.max(0, (1 / q - 1 / end) / (1 / from - 1 / end)));
	return x * x * (3 - 2 * x);
}

/**
 * THE GROUND RUNS OUT INTO THE SKY. The disc fades to the fog's colour, and at the height where it ended the sky has its
 * own: a hard line. So its outer part is a ring of its own that fades out (its vertices carry how much is left: no
 * texture). The disc inside stays solid: reflections, bounce light and water need a ground that is not see-through.
 * At full fade the ring starts at a quarter of the radius: never inside the scene, the disc is four times as wide.
 * @param {any} scene @param {any} disc @param {number} fade 0 = the whole disc is solid @returns {number} how much of the radius is solid
 */
function groundRim(scene, disc, fade) {
	let rim = scene.getObjectByName(RIM);
	if (!rim && fade > 0) {
		rim = new THREE.Mesh(
			new THREE.RingGeometry(0.5, 1, 64, RIM_ROWS),
			new THREE.MeshStandardMaterial({ vertexColors: true, transparent: true, depthWrite: false }) // what is see-through behind it still shows
		);
		// grain of half a step either way, against bands in a dark sky (the effects' picture holds 8 bits). Over how much is
		// left of the ring: three's own `dithering` fades with it, and the bands stayed where it is thinnest
		rim.material.onBeforeCompile = (/** @type {any} */ shader) => {
			shader.fragmentShader = shader.fragmentShader.replace(
				'#include <dithering_fragment>',
				'gl_FragColor.rgb += (fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) - 0.5) / 255.0 / max(gl_FragColor.a, 0.02);'
			);
		};
		rim.material.userData.groundRim = true; // no screen shade on it in the Cinematic view (cinematic/pipeline.js groundMrt)
		rim.geometry.setAttribute('color', new THREE.BufferAttribute(new Float32Array(rim.geometry.attributes.position.count * 4).fill(1), 4));
		rim.name = RIM;
		rim.rotation.copy(disc.rotation);
		rim.position.copy(disc.position);
		rim.receiveShadow = true;
		rim.renderOrder = -100; // it lies behind all else that is see-through
		envRoot(scene).add(rim);
	}
	if (!rim) return 1;
	rim.visible = disc.visible && fade > 0;
	if (!rim.visible) return 1;
	const from = 1 - 0.75 * fade;
	if (rim.userData.from !== from) {
		rim.userData.from = from;
		const { position, color } = rim.geometry.attributes;
		for (let i = 0; i < position.count; i++) {
			const q = 1 / (1 / from + (1 - 1 / from) * (Math.floor(i / 65) / RIM_ROWS));
			const k = q / Math.hypot(position.getX(i), position.getY(i));
			position.setXY(i, position.getX(i) * k, position.getY(i) * k);
			color.setW(i, groundLeft(q, from));
		}
		position.needsUpdate = color.needsUpdate = true;
	}
	return from;
}

/** Create/update/remove `env-extra-*` lights to mirror state.lights @param {any} scene @param {any[]} defs */
function reconcileExtraLights(scene, defs) {
	const root = envRoot(scene);
	const wanted = new Set(defs.map((def) => EXTRA_PREFIX + def.id));
	for (const child of [...root.children]) {
		if (child.name.startsWith(EXTRA_PREFIX) && !wanted.has(child.name)) root.remove(child);
	}
	for (const def of defs) {
		let light = root.getObjectByName(EXTRA_PREFIX + def.id);
		if (!light) {
			if (def.kind === 'hemisphere') light = new THREE.HemisphereLight();
			else if (def.kind === 'point') light = new THREE.PointLight();
			else light = new THREE.DirectionalLight();
			light.name = EXTRA_PREFIX + def.id;
			root.add(light);
		}
		light.color.set(def.color ?? '#ffffff');
		if (def.kind === 'hemisphere' && light.groundColor) light.groundColor.set(def.groundColor ?? '#444444');
		light.intensity = def.intensity ?? 1;
		if (def.position) light.position.fromArray(def.position);
	}
}

/**
 * L4: "does the post stack tone-map the frame itself?"
 *
 * A REGISTRATION SEAM rather than an import: this module is reached from the
 * viewMode/scene side, and importing scenePost (which imports history, which
 * imports flowRuntime) to answer one boolean is exactly the kind of edge that
 * TDZ-crashes the SSR prerender. Outline.svelte owns the composer and registers
 * the answer — the registerAnnotationsPersistence pattern.
 * @type {() => boolean}
 */
let toneMappingOwner = () => false;

/**
 * 72 LK3: the VR look decides what the curve finally is while a session runs (xrLook.js, through this
 * seam for the reason above). Identity otherwise.
 * @type {(constant: number, hasSkyImage: boolean) => number}
 */
let toneFilter = (constant) => constant;
/** @param {((constant: number, hasSkyImage: boolean) => number) | null} fn */
export function setToneFilter(fn) {
	toneFilter = fn ?? ((constant) => constant);
}
/** what the last apply knew about the sky image @type {{ready: boolean, mode: string}} */
let lastHdriTone = { ready: false, mode: '' };

/** The curve alone, with no rig rebuild: a VR session starting or ending moves only this */
export function reapplyToneMapping() {
	const renderer = /** @type {any} */ (get(globalRenderer));
	if (!renderer) return;
	const wanted = toneMappingOwner()
		? THREE.NoToneMapping
		: lastHdriTone.ready
			? toneMappingConstant(lastHdriTone.mode)
			: THREE.ACESFilmicToneMapping;
	setToneMapping(renderer, toneFilter(wanted, lastHdriTone.ready));
}

/** @param {(() => boolean) | null} fn */
export function registerToneMappingOwner(fn) {
	toneMappingOwner = fn ?? (() => false);
	applyEnvironment(); // the answer may have changed since the last apply
}

/**
 * 37-hdri — the HDRI LAYER, a registration seam for the same reason as the tone-mapping owner:
 * the loader reaches the Explorer, the asset pull and the quality governor, and none of that may
 * sit in this module's import graph. `hdri/hdriRuntime.js` registers it (startEnvironment loads
 * it lazily). Until then — and on the server — an HDRI payload renders its flat colours.
 * @type {(scene: any, renderer: any, payload: any, opts: {passthrough: boolean}) => {ready: boolean, background: boolean, toneMapping: string, rotation: number}}
 */
let hdriLayer = () => ({ ready: false, background: false, toneMapping: '', rotation: 0 });

/** @param {typeof hdriLayer | null} fn */
export function registerHdriLayer(fn) {
	hdriLayer = fn ?? (() => ({ ready: false, background: false, toneMapping: '', rotation: 0 }));
	applyEnvironment();
}

/** three's tone mapping constant for an HDRI payload's curve @param {string} mode */
function toneMappingConstant(mode) {
	if (mode === 'agx') return THREE.AgXToneMapping;
	if (mode === 'neutral') return THREE.NeutralToneMapping;
	return THREE.ACESFilmicToneMapping;
}

/** 202 G6: a preset shown while the pointer rests on its chip. LOCAL only: the store, storage and peers never see it;
 * the scene just renders it until the preview ends or a real write lands @type {any} */
let previewState = null;

/** 202 G6: preview a plain preset key (null = back to the real state). Returns whether a preview is showing.
 * Pro looks, custom and saved presets are not previewed (they are a stack / payload write, not a key).
 * @param {string | null} key */
export function previewEnvironment(key) {
	previewState = key && PRESETS[key] && key !== get(environment).preset ? { ...get(environment), preset: key, customPreset: null } : null;
	drawFree = true; // the pointer of this device's user
	applyEnvironment();
	return !!previewState;
}

// ---- tpenv-v1: the Set Look Preset node's PLAY LAYER -----------------------------
// LOCAL per peer (the Set Look rule): the trigger is replicated, so each peer blends its own view. The store,
// storage and peers never see it; the authored look shows again when Play ends.

/** `shown`: the flash guard let its blend start (drawGate)
 * @type {{from: any, to: any, fromExp: number, toExp: number, lights: any[], t0: number, dur: number, shown: boolean} | null} */
let playLook = null;
/** the project's named looks (tpenvProject.js keeps it current; /play has none) @type {Record<string, any>} */
let projectLooksMap = {};
/** @param {Record<string, any> | null} map */
export function setProjectLooks(map) {
	projectLooksMap = map ?? {};
}
/** tpenv-v1: the project's named looks now (global.tpenv), for the AI's look tools */
export function projectLooksNow() {
	return projectLooksMap;
}

/** the blend's state now, or null when no play look runs */
function playState() {
	if (!playLook) return null;
	const t = playLook.dur > 0 ? Math.min(1, (performance.now() - playLook.t0) / playLook.dur) : 1;
	return {
		...get(environment),
		preset: 'custom',
		customPreset: blendPayload(playLook.from, playLook.to, t),
		exposure: playLook.fromExp + (playLook.toExp - playLook.fromExp) * t,
		lights: playLook.lights
	};
}

let playTicking = false;
let playLastApply = 0;
function tickPlayLook() {
	if (playTicking) return;
	playTicking = true;
	const step = () => {
		if (!playLook) return void (playTicking = false);
		const now = performance.now();
		const done = now - playLook.t0 >= playLook.dur;
		// ~30 a second is smooth for sky and light; each apply rebuilds fog and the backdrop
		if (done || now - playLastApply >= 33) {
			playLastApply = now;
			applyEnvironment();
		}
		if (done) return void (playTicking = false);
		requestAnimationFrame(step);
	};
	if (typeof requestAnimationFrame === 'undefined') {
		playTicking = false;
		applyEnvironment();
	} else requestAnimationFrame(step);
}

/**
 * Blend this peer's view to a named look (scene > project > built-in) over `seconds`. Sky, light, fog and
 * exposure; a pro look's post effects are not part of it. Returns false for a name nothing holds.
 * @param {string} name @param {unknown} seconds
 */
export function playLookPreset(name, seconds) {
	// a play layer only: a peer still editing gets the replicated trigger too, and keeps the authored look
	if (get(isLocked) !== true) return false;
	const env = get(environment);
	const hit = resolveLook(name, { scene: env.looks ?? null, project: projectLooksMap, builtins: PRESETS });
	if (!hit) return false;
	const look = hit.from === 'builtin' ? hit.look : sanitizePayload(hit.look) ?? {};
	const target = { ...env, ...stateFromLook(look, PRESETS) };
	const now = playState() ?? env;
	playLook = {
		from: presetPayload(now),
		to: presetPayload(target),
		fromExp: now.exposure ?? 1,
		toExp: target.exposure ?? 1,
		lights: target.lights ?? [],
		t0: typeof performance === 'undefined' ? 0 : performance.now(),
		dur: blendSecondsOf(seconds) * 1000,
		shown: false // set where it is drawn (drawGate), when the flash guard lets the blend start
	};
	tickPlayLook();
	return true;
}

/** Play ended (or a test): the authored look shows again */
export function clearPlayLook() {
	if (!playLook) return;
	playLook = null;
	applyEnvironment();
}

/** the play layer, for the suites: null or {to, t} @returns {any} */
export function playLookNow() {
	return playLook ? { to: playLook.to, exposure: playLook.toExp, done: performance.now() - playLook.t0 >= playLook.dur } : null;
}

// PHOTOSENSITIVITY, at the one place the sky is drawn. Whatever asks for a new sky, light, fog or exposure (a look
// from the room, a look node in Play, a scene load, something not written yet) ends here, and a change that can be
// seen asks the shared flash guard first. One that is refused is not drawn: the last sky stays, and the newest state
// is tried again until the guard allows it. Free: a change made by hand on this device (drawFree, set by its writer
// right before the apply), and the frames of a blend that was allowed to start.
const DRAW_RETRY_MS = 100;
const SEEN_KEYS = ['preset', 'customPreset', 'exposure', 'lights', 'shadowLevel', 'storm', 'rain', 'lodBias'];
/** what a play look does not blend: it comes from the authored state while one runs */
const UNBLENDED_KEYS = ['shadowLevel', 'storm', 'rain', 'lodBias'];
/** @type {{state: any, seen: string, end: string, until: number} | null} the state the last apply drew; `end`: where
 * its blend goes, and `until` when it is there */
let drawnLook = null;
let drawFree = false;
/** @type {any} */
let drawRetry = null;

/** what a play look shows once its blend is over, as seenOf tells it @param {NonNullable<typeof playLook>} look */
function playEnd(look) {
	return seenOf({ ...get(environment), preset: 'custom', customPreset: look.to, exposure: look.toExp, lights: look.lights });
}

/** `state` with the listed fields of `from` @param {any} state @param {any} from @param {string[]} keys */
function withFields(state, from, keys) {
	const out = { ...state };
	for (const key of keys) out[key] = from[key];
	return out;
}

/** the state to draw now: the wanted one, or the last drawn while the flash guard refuses the change
 * @param {boolean} free the change was made by hand on this device, or has asked the guard already */
function drawGate(free) {
	const nowMs = typeof performance === 'undefined' ? Date.now() : performance.now();
	const ask = () => flashGuard.allow(nowMs, get(reducedFlash));
	const again = () => {
		drawRetry ??= setTimeout(() => {
			drawRetry = null;
			applyEnvironment();
		}, DRAW_RETRY_MS);
	};
	/** the play look, when it is what this apply draws */
	const look = previewState ? null : playLook;
	const starting = !!look && !look.shown;
	let state = previewState ?? playState() ?? get(environment);
	const last = drawnLook;
	const rest = (/** @type {any} */ s) => JSON.stringify(UNBLENDED_KEYS.map((key) => s[key] ?? null));
	if (look && starting && last) {
		// A start asks whatever else this apply is for: a free apply must not let a waiting look through. A look node
		// that asks again for the look on screen changes nothing; nor does one for the look being blended to, unless
		// it would get there sooner than the blend that runs.
		const end = playEnd(look);
		const same = end === last.seen || (end === last.end && nowMs + look.dur >= last.until && rest(state) === rest(last.state));
		if (!same && !ask()) return again(), last.state;
	} else if (!free && last) {
		if (look) {
			// a blend that runs: its own frames are free, a change under it is not
			if (rest(state) !== rest(last.state) && !ask()) {
				again();
				state = withFields(state, last.state, UNBLENDED_KEYS);
			}
		} else if (seenOf(state) !== last.seen && !ask()) {
			again();
			// what is not seen at once (wind, the named looks) is not held back
			return withFields(state, last.state, SEEN_KEYS);
		}
	}
	if (look && starting) {
		// the blend starts now, from the sky on screen
		look.shown = true;
		look.t0 = nowMs;
		if (last) {
			look.from = presetPayload(last.state);
			look.fromExp = last.state.exposure ?? 1;
		}
		state = playState();
		if (typeof requestAnimationFrame !== 'undefined') tickPlayLook();
	}
	drawnLook = { state, seen: seenOf(state), end: look ? playEnd(look) : '', until: look ? look.t0 + look.dur : 0 };
	return state;
}

/** Re-apply the current environment to the scene/renderer */
export function applyEnvironment() {
	const scene = get(globalScene);
	/** @type {any} */
	const renderer = get(globalRenderer);
	const free = drawFree;
	drawFree = false;
	if (!scene) return;
	const state = drawGate(free);
	const preset = presetPayload(state);

	// 37-hdri: the HDRI layer first — when its PMREM is ready it owns the sky (unless the payload
	// says light-only) and the ambient; while it loads, the payload's flat colours show
	const passthrough = !!get(passthroughActive);
	const hdri = hdriLayer(scene, renderer, preset, { passthrough });

	// passthrough (90): local view mode — the room shows through where the sky
	// would render; the replicated env STATE keeps its colors untouched
	if (passthrough) {
		// fix-film: 'dim' keeps a faint black veil over the room (an alpha-0.6 backdrop the
		// compositor blends the camera feed under); 'room' leaves nothing (three clears to clear)
		scene.background = get(roomLook) === 'dim' ? dimBackdrop() : null;
		scene.fog = null;
		setHeightFog([0, 0, 0, 0]);
	} else {
		// 30 author-kit: a gradient sky when the payload carries one, else the flat colour
		const gradient = skyGradientOf(preset);
		if (!(hdri.ready && hdri.background)) {
			const starry = skyStarsOf(preset);
			if (!starry) dropStarsTexture();
			const sky = (starry && starsTexture(preset.background)) || (gradient && gradientTexture(gradient)) || new THREE.Color(preset.background);
			// fix-film: over a camera feed three clears a COLOUR background to transparent, so the
			// scene's sky would vanish — a 1x1 texture of that colour is drawn as an opaque backdrop
			scene.background = get(skyOverRoom) && sky instanceof THREE.Color ? solidBackdrop(sky) : sky;
		}
		// fog never swallows a big scene: a PRESET's reach grows with the scene bounds; a fog the
		// user set by hand (`fit: false`) keeps its own (36 A5, fogReach.js)
		// 102b-papercuts: `kind` distance / height = exponential fog (height adds the ground layer, fogShader.js);
		// absent = the linear fog every older document and build has
		const kind = preset.fog ? fogKindOf(preset.fog) : 'linear';
		scene.fog = !preset.fog
			? null
			: kind === 'linear'
				? new THREE.Fog(preset.fog.color, preset.fog.near, fogFarFor(preset.fog, sceneRadius()))
				: new THREE.FogExp2(preset.fog.color, fogDensityOf(preset.fog));
		const layer = heightFogParams(preset.fog);
		setHeightFog(layer);
		if (layer[2] > 0.5) ensureHeightFogShader(scene);
	}
	backgroundColor.set(preset.background);

	if (renderer) {
		// L4: the post stack may own tone mapping. A ToneMapping entry maps the same
		// image the renderer would, so leaving the renderer's own pass on grades it
		// TWICE — visibly crushed highlights. The stack says so through the seam
		// below rather than this module importing it, which keeps environment out of
		// the post/history import family entirely.
		// 37-hdri: an HDRI picks its curve (ACES unless the payload says AgX/Neutral) — this is
		// what VR and the PiP inset show; the desktop composer gets the same curve as a pass
		lastHdriTone = { ready: hdri.ready, mode: hdri.toneMapping };
		reapplyToneMapping();
		// exposure is only read by three's tone mapping chunk, so it is inert under
		// NoToneMapping — left as authored so switching back needs no re-apply
		setExposure(renderer, (preset.exposure ?? 1) * (state.exposure ?? 1));
		// honor a persisted 'off' shadow pref here too: the renderer arrives
		// after lightParams' first subscribe fires (which would no-op on a null
		// renderer), so re-assert it on every apply
		// (26-D: through shadowsDisabled, so the quality governor's override survives an apply)
		if (renderer.shadowMap) renderer.shadowMap.enabled = !shadowsDisabled();
	}

	const { hemi, sun } = rigLights(scene, !!preset.hemi);
	if (hemi) {
		// 37-hdri: the image-based light IS the ambient once it is ready — the hemi stands down
		if (preset.hemi && !hdri.ready) {
			hemi.visible = true;
			hemi.color.set(preset.hemi.sky);
			hemi.groundColor.set(preset.hemi.ground);
			hemi.intensity = preset.hemi.intensity * userLightFactor;
		} else hemi.visible = false;
	}
	if (sun) {
		if (preset.sun) {
			sun.visible = true;
			sun.color.set(preset.sun.color);
			sun.intensity = preset.sun.intensity * userLightFactor;
			// 37-hdri: the rig sun turns with the HDRI so the shadows keep agreeing with the sky
			sun.position.fromArray(hdri.ready ? rotateAboutY(preset.sun.position, hdri.rotation) : preset.sun.position);
			// fit the ortho shadow frustum to the scene: sceneBounds re-calls
			// applyEnvironment when the radius changes by >1, so the frustum
			// tracks scene growth for free
			if (sun.castShadow && sun.shadow) {
				const r = Math.min(Math.max(sceneRadius() * 1.2, 15), 120);
				const cam = sun.shadow.camera;
				cam.left = -r;
				cam.right = r;
				cam.top = r;
				cam.bottom = -r;
				// the shadow camera sits AT the sun (a preset's 12-17 m out), so a near of 0.5 dropped every caster
				// farther toward the sun than that from the map (a 20 m box cast half a shadow, shadow-levels-106 on a
				// GPU). An orthographic near may be negative: start the depth window behind the fitted sphere and keep
				// its LENGTH (4r - 0.5): the bias is a share of it, so a longer window moved every shadow edge (castle-
				// courtyard 2.5 % of pixels); kept, only the casters that were missing change. Not under Far: a
				// SunLightShadow reads its near as the cascades' margin over the casters
				cam.near = sun.shadow.isSunLightShadow ? 0.5 : Math.min(0.5, sun.position.length() - r);
				cam.far = cam.near + r * 4 - 0.5;
				cam.updateProjectionMatrix();
			}
		} else sun.visible = false;
	}

	// shadow catcher: visible only when the sun casts and shadows aren't off.
	// CO4: it STAYS in passthrough — ShadowMaterial only DARKENS, which composites
	// correctly over the camera feed, and that darkening is what glues a virtual
	// object to a real table (the sky/fog lift above is the whole AR stand-down;
	// the sun rig keeps casting untouched)
	const shadowsOff = shadowsDisabled();
	// 30 author-kit: an authored solid ground receives the shadows itself, so the catcher
	// (which only darkens) stands down while the ground shows
	// (and, like the sky, the ground lifts in passthrough: it would cover the real room)
	const ground = skyGroundOf(preset);
	const groundShown = !!ground && !wireframeActive() && !get(passthroughActive);
	const disc = groundDisc(scene, !!ground);
	if (disc) {
		disc.visible = groundShown;
		if (ground) {
			disc.material.color.set(ground.color);
			disc.material.roughness = ground.roughness;
		}
		const span = Math.max(200, sceneRadius() * 4);
		const solid = groundRim(scene, disc, ground?.fade ?? 0) * span;
		disc.scale.set(solid, solid, solid);
		disc.material.userData.groundRuns = solid < span;
		const rim = scene.getObjectByName(RIM);
		if (rim && ground) {
			rim.scale.set(span, span, span);
			rim.material.color.copy(disc.material.color);
			rim.material.roughness = ground.roughness;
		}
	}
	const catcher = shadowCatcher(scene, !!(preset.sun && !shadowsOff));
	if (catcher) {
		catcher.visible = !!(preset.sun && !shadowsOff) && !groundShown && !wireframeActive();
		const span = Math.max(60, sceneRadius() * 2);
		catcher.scale.set(span, span, span);
	}

	reconcileExtraLights(scene, state.lights ?? []);
	applySceneShadowLevel(scene, renderer, sun);
	if (state.storm) void withStorm();
}

/** 107b H1: told BEFORE every local, replicated write (hand edits get an undo step: ai/sceneSetupHistory.js registers
 * it, so nothing here reaches history) @type {(() => void) | null} */
let localWrite = null;
/** @param {(() => void) | null} fn */
export function watchEnvironmentWrites(fn) {
	localWrite = fn;
}

/** Apply a state change locally, persist and replicate @param {any} partial @param {boolean} [replicate] */
export function commit(partial, replicate = true) {
	previewState = null;
	if (replicate) localWrite?.();
	// a gesture writes several times inside one millisecond; peers take only a strictly newer stamp
	const state = { ...get(environment), ...partial, changedAt: localStamp() };
	environment.set(state);
	drawFree = true; // a change made on this device
	applyEnvironment();
	if (!replicate) return;
	environmentSync.broadcast({ type: 'environment', ...state });
}

/**
 * 85 H4 / H5 / H7: a whole environment state through the one write path — the agent's set_sky / set_light
 * and their undo (the `environment` history kind, ai/sceneSetupHistory.js). Persists, applies, replicates.
 * @param {{preset?: string, exposure?: number, customPreset?: any, lights?: any[], lodBias?: number, shadowLevel?: string, looks?: any, wind?: any, rain?: any, storm?: any}} state
 */
export function commitEnvironment(state) {
	commit({
		preset: state.preset ?? 'studio',
		exposure: state.exposure ?? 1,
		customPreset: state.customPreset ?? null,
		lights: Array.isArray(state.lights) ? state.lights : [],
		lodBias: lodBiasOf(state) === 1 ? undefined : lodBiasOf(state),
		shadowLevel: shadowLevelOf(state.shadowLevel) === 'basic' ? undefined : shadowLevelOf(state.shadowLevel),
		// tpenv-v1: the scene's named looks ride the same step (an entry from before them has none and leaves them alone)
		...(state.looks !== undefined ? { looks: looksOf(state) } : {}),
		// the storm likewise; an undo step names it (null = none)
		...(state.storm !== undefined ? { storm: stormOf(state.storm) ?? undefined } : {}),
		// the wind too: only a caller that names it changes it (null = still air)
		...(state.wind !== undefined ? { wind: windOf(state.wind) ?? undefined } : {}),
		// the rain rides it the same way: null clears it, a caller that does not name it leaves it alone
		...(state.rain !== undefined ? { rain: rainOf(state.rain) ?? undefined } : {})
	});
}

/** tpenv-v1: a received / loaded custom look (wire, .tpscene, autosave) through the .tpenv sanitizer @param {any} v */
export function customPresetOf(v) {
	return v == null ? null : sanitizePayload(v, 'customPreset');
}

/** tpenv-v1: received / loaded extra lights, validated the same way (known kinds, at most MAX_LIGHTS) @param {any} v */
export function lightsOf(v) {
	return Array.isArray(v) ? (sanitizePayload({ lights: v })?.lights ?? []) : [];
}

/** tpenv-v1: the scene's named looks, validated (a received state is data) or undefined when none @param {any} state */
export function looksOf(state) {
	const looks = sanitizeLooks(state?.looks);
	return Object.keys(looks).length ? looks : undefined;
}

/** tpenv-v1: the project's default look (global.tpenv "look"), set by tpenvProject.js; a scene whose file
 * says nothing about its look opens with it @type {any} */
let projectDefaultLook = null;
/** @param {any} look a validated payload, or null */
export function setProjectDefaultLook(look) {
	projectDefaultLook = look ?? null;
}
/** the state a scene with no look of its own opens with */
function defaultState() {
	return projectDefaultLook ? { ...DEFAULT_STATE, ...stateFromLook(projectDefaultLook, PRESETS) } : { ...DEFAULT_STATE };
}

/** User action: switch preset/exposure (extra lights survive preset switches)
 * @param {string} preset @param {number=} exposure */
export function setEnvironment(preset, exposure) {
	commit({
		preset: PRESETS[preset] || preset === 'custom' ? preset : 'studio',
		exposure: exposure ?? get(environment).exposure ?? 1
	});
}

/**
 * The live custom payload an edit writes into: a copy of what renders now, labelled Custom as before.
 * 78-int PL16: it REMEMBERS the preset it came from (`basedOn`, an additive key — older peers and old
 * scenes simply have none), so the panel can say "Cinematic · Modified: sun" and Reset to it.
 */
export function detachedPayload() {
	const state = get(environment);
	const payload = JSON.parse(JSON.stringify(presetPayload(state)));
	payload.label = 'Custom';
	const basedOn = basedOnOf(state, PRESETS);
	if (basedOn) payload.basedOn = basedOn;
	else delete payload.basedOn;
	return payload;
}

/**
 * 15-C: the scene inspector's Background / Fog controls wrote the scene (and
 * the backgroundColor store) DIRECTLY, and the next applyEnvironment() restored
 * the preset's values — so the edit looked like it did nothing. (Invisible
 * until the color picker's dead `on:input` was fixed, since the handler never
 * ran at all.) Editing the sky now detaches into a live custom payload, exactly
 * like editRigComponent: it sticks, persists and replicates.
 * 37-hdri: `hdri` is the third sky field — a partial patch merged into the payload's hdri
 * (hdriCore.mergeHdriPatch), `null` removes it. It rides the same commit, so an HDRI pick,
 * rotation or exposure drag persists and replicates like a background colour does.
 * @param {{background?: string, fog?: {color?: string, near?: number, far?: number, kind?: string, density?: number, base?: number, thickness?: number} | null, hdri?: any}} patch
 * @param {{replicate?: boolean}} [opts]
 */
export function editEnvSky(patch, opts = {}) {
	const payload = detachedPayload();
	if (patch.background !== undefined) payload.background = patch.background;
	if (patch.hdri !== undefined) {
		const next = mergeHdriPatch(payload.hdri, patch.hdri);
		if (next) payload.hdri = next;
		else delete payload.hdri;
	}
	// 36 A5: a patch naming near/far makes the fog AUTHORED (`fit: false`): applyEnvironment
	// then keeps its exact reach instead of growing it to the scene's (fogReach.js)
	if (patch.fog !== undefined) payload.fog = mergeFogPatch(payload.fog, patch.fog);
	// `replicate: false` = a RECEIVER applying a peer's sky (the legacy `color` message for
	// 'background'/'fog'): it lands in the environment like any edit, so it survives the next
	// applyEnvironment, but is not sent on (golden rule 1)
	commit({ preset: 'custom', customPreset: payload }, opts.replicate !== false);
}

// ---- custom presets (IndexedDB + JSON export/import) ---------------------

export const PRESET_KEY = 'envpreset:';

/** tpenv-v1: the project's looks file (tpenvProject.js registers it after boot): saved presets live in
 * global.tpenv now, not in `envpreset:` records @type {{save: (name: string, payload: any) => Promise<any>, remove: (name: string) => Promise<any>} | null} */
export let projectLooksApi = null;
/** @param {{save: (name: string, payload: any) => Promise<any>, remove: (name: string) => Promise<any>} | null} api */
export function registerProjectLooks(api) {
	projectLooksApi = api;
}

export async function loadEnvPresets() {
	if (projectLooksApi) return; // tpenv-v1: tpenvProject publishes the list from global.tpenv
	try {
		const keys = await idbKeys();
		const names = keys.filter((/** @type {any} */ key) => String(key).startsWith(PRESET_KEY));
		const list = [];
		for (const key of names) {
			const payload = await idbGet(String(key));
			if (payload) list.push({ name: String(key).slice(PRESET_KEY.length), payload });
		}
		envPresets.set(list);
	} catch {
		envPresets.set([]);
	}
}

// ---- preset LIBRARY broadcast (86): peers can apply your presets by name ---

const PRESETS_BROADCAST_CAP = 2_000_000; // bytes of JSON, roughly

/** the message carrying this peer's whole preset library */
export function envPresetsState() {
	/** @type {any} */
	const peer = get(peers);
	let presets = get(envPresets);
	while (presets.length && JSON.stringify(presets).length > PRESETS_BROADCAST_CAP)
		presets = presets.slice(0, presets.length - 1);
	return { type: 'envpresets', presets };
}

export function broadcastEnvPresets() {
	/** @type {any} */
	const peer = get(peers);
	if (peer) peer.send(envPresetsState());
}

/** receiver side @param {any} data */
export function applyRemoteEnvPresets(data) {
	if (!data?.from) return;
	// tpenv-v1: a peer's library is data: each row validated, at most MAX_LOOKS
	const rows = (Array.isArray(data.presets) ? data.presets : [])
		.slice(0, MAX_LOOKS)
		.map((/** @type {any} */ row) => ({ name: lookNameOf(row?.name), payload: sanitizePayload(row?.payload) }))
		.filter((/** @type {any} */ row) => row.name && row.payload);
	peerEnvPresets.update((map) => ({ ...map, [data.from]: rows }));
}

/** drop a disconnected peer's library @param {string} peerId */
export function dropPeerEnvPresets(peerId) {
	peerEnvPresets.update((map) => {
		const next = { ...map };
		delete next[peerId];
		return next;
	});
}

// ---- replication ----------------------------------------------------------

/** the storm as a state / save field: absent when there is none @param {any} state @returns {{storm?: any}} */
function stormField(state) {
	const storm = stormOf(state?.storm);
	return storm ? { storm } : {};
}

// PHOTOSENSITIVITY, the sky's part. A look from the room (sky, fog, exposure, lights, storm) changes the whole view at
// once, so every change of it that can be seen asks the shared flash guard first (storm/flashGuard.js: two a second,
// one in two seconds when reduced). There is no size below which a change is free: how large a step looks cannot be
// told from its numbers. One that is refused waits here; a newer one takes its place, and what waits is shown as soon
// as the guard allows, so this device ends on the room's look.
const HELD_RETRY_MS = 100;
/** a stamp is a time on the session clock. One far ahead of it is not taken: the next change here is stamped one
 * past the last, and a stamp near the largest number would leave no room for it. A day covers a clock that is wrong. */
const STAMP_AHEAD_MS = 24 * 60 * 60_000;
/** @type {any} the newest received state that has not been shown yet */
let held = null;
/** @type {any} */
let heldTimer = null;

/** what of a state the eye sees at once (not: wind, the named looks), as one string to compare @param {any} state */
function seenOf(state) {
	return JSON.stringify([presetPayload(state), state.exposure ?? 1, state.lights ?? [], state.shadowLevel ?? 'basic', state.storm ?? null, state.rain ?? null, state.lodBias ?? 1]);
}

/** a received exposure: a number the renderer can use @param {any} v */
function exposureOf(v) {
	const n = v == null ? 1 : Number(v);
	return Number.isFinite(n) ? Math.min(20, Math.max(0, n)) : 1;
}

/** a stamp for a change made here: newer than what shows AND than what waits, which it replaces */
function localStamp() {
	const stamp = nextStamp(Math.max(get(environment).changedAt || 0, held?.changedAt || 0));
	held = null;
	return stamp;
}

/** @param {any} state */
function showRemote(state) {
	held = null;
	const nowMs = typeof performance === 'undefined' ? Date.now() : performance.now();
	// nothing seen changes: taken, and drawn as any other apply (what is on screen may be older than the store).
	// A change waits its turn behind one that waits to be drawn here, so a stream from the room cannot keep it back
	const same = seenOf(state) === seenOf(get(environment));
	if (same || (!drawRetry && flashGuard.allow(nowMs, get(reducedFlash)))) {
		environment.set(state);
		drawFree = !same; // asked just above
		applyEnvironment();
		return;
	}
	held = state;
	heldTimer ??= setTimeout(() => {
		heldTimer = null;
		if (held) showRemote(held);
	}, HELD_RETRY_MS);
}

/** Remote/handshake apply: newest change wins @param {any} data */
export function applyRemoteEnvironment(data) {
	if (!data?.preset || typeof data.preset !== 'string') return;
	const at = data.changedAt ?? 0;
	if (typeof at !== 'number' || !(at <= sessionNow() + STAMP_AHEAD_MS)) return;
	// (below 0 = this page joined with nothing of its own: even a sky nobody touched is newer)
	if (!environmentSync.newer(at, Math.max(get(environment).changedAt ?? 0, held?.changedAt ?? -1))) return;
	showRemote({
		preset: data.preset,
		exposure: exposureOf(data.exposure),
		customPreset: customPresetOf(data.customPreset),
		lights: lightsOf(data.lights),
		...(lodBiasOf(data) !== 1 ? { lodBias: lodBiasOf(data) } : {}),
		...(shadowLevelOf(data.shadowLevel) !== 'basic' ? { shadowLevel: shadowLevelOf(data.shadowLevel) } : {}),
		...stormField(data),
		...(looksOf(data) ? { looks: looksOf(data) } : {}),
		...(windOf(data.wind) ? { wind: windOf(data.wind) } : {}),
		...(rainOf(data.rain) ? { rain: rainOf(data.rain) } : {}),
		changedAt: at
	});
}

// 46 P2 — THE PER-SCENE LOD DISTANCE BIAS. It rides the environment singleton on purpose: when
// detail steps down is a decision about how the scene LOOKS (the user's words), it is scene data
// like the sky — latest-wins on the same stamp, saved with the scene, sent in the handshake —
// with no new message type. 1 = the default (absent from every save); > 1 keeps detail longer,
// < 1 steps down sooner. lod.js multiplies it into the quality governor's bias.

/** Clamp a state's bias into the range the UI offers. @param {any} state */
export function lodBiasOf(state) {
	const v = Number(state?.lodBias);
	return Number.isFinite(v) && v > 0 ? Math.min(4, Math.max(0.25, v)) : 1;
}

environment.subscribe((state) => sceneLodBias.set(lodBiasOf(state)));

// SCENE WIND: `environment.wind` {direction, strength, gust}, absent = still air. It rides this singleton like the
// LOD bias (saved, sent in the handshake, latest change wins) and everything it moves is a pure function of the
// shared clock, so a gust is never sent. Consumers read wind/windField.js, a leaf, not this module.
environment.subscribe((state) => setSceneWind(windOf(state.wind)));

/** Configure Scene, Wind: set the scene's wind (replicated). @param {any} wind null = still air */
export function setWind(wind) {
	const v = windOf(wind);
	if (JSON.stringify(v) === JSON.stringify(windOf(get(environment).wind))) return;
	commit({ wind: v ?? undefined });
}
environment.subscribe((state) => sceneShadowsOff.set(shadowLevelOf(state.shadowLevel) === 'off'));
// 106: the Cinematic view (Far drawn as Soft) and an XR session (the headset tier) re-apply through hooks the lazy
// chunk wires the first time it loads: both only change what a Soft / Far scene draws, and such a scene has
// loaded the chunk already (a capped device that draws Basic stays Basic when it presents).

environment.subscribe((state) => state.rain && wet('wake')); // weather/wetRuntime.js draws it

/** S0 measurement only (debug hook): draw as another tier would, to price Soft / Far on a capped device. */
let shadowTierOverride = /** @type {null | 'pc' | 'phone' | 'quest'} */ (null);
/** @param {null | 'pc' | 'phone' | 'quest'} tier */
export function setShadowTierOverride(tier) {
	shadowTierOverride = tier;
	applyEnvironment();
}

/** This device's shadow tier (the 98 finish tier facts; read per apply). @param {any} [renderer] */
export function shadowTier(renderer) {
	if (shadowTierOverride) return shadowTierOverride;
	const nav = typeof navigator !== 'undefined' ? navigator : null;
	return shadowTierOf({
		presenting: !!renderer?.xr?.isPresenting,
		headset: !!nav && isHeadsetUA(nav.userAgent),
		phone: typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches
	});
}

/** What this device draws for the scene's ask right now (the Cinematic view draws Far as Soft on top: shadowLevels).
 * @param {any} [renderer] */
export function drawnSceneShadowLevel(renderer) {
	return drawnShadowLevel(get(environment).shadowLevel, shadowTier(renderer ?? get(globalRenderer)));
}

// 106 S1: Soft / Far are a lazy chunk; Basic and Off never load it. Once loaded it stays (it restores
// Basic itself when the level goes back), so a scene that never asks pays one comparison per apply.
/** @type {any} */
let shadowLevelsMod = null;
let shadowLevelsLoading = false;
/** For the suites: has THIS module loaded the Soft / Far chunk (a scene that never asks never does). The debug hook
 * row loads the chunk for the console, which does not count: only environment's own import arms it. */
export function shadowLevelsLoadedForTest() {
	return !!shadowLevelsMod;
}
/** the drawn level the last apply saw (mac-shadow-cubes: a level change redraws every shadow map once) */
let lastDrawnLevel = /** @type {string | null} */ (null);
/** @param {any} scene @param {any} renderer @param {any} sun */
function applySceneShadowLevel(scene, renderer, sun) {
	const drawn = drawnSceneShadowLevel(renderer);
	if (drawn !== lastDrawnLevel) {
		lastDrawnLevel = drawn;
		markShadowsDirty('shadow quality');
	}
	if (shadowLevelsMod)
		return shadowLevelsMod.applyShadowLevel({ scene, renderer, sun, drawn, tier: shadowTier(renderer), radius: sceneRadius(), asked: shadowLevelOf(get(environment).shadowLevel), reapply: applyEnvironment });
	// 106 S2b: the device's Contact shadows switch set to On draws the pass at Basic too (pc tier; the rule is
	// shadowLevelParams.contactShadowsOn, in the chunk)
	if (drawn !== 'soft' && drawn !== 'far' && !(drawn === 'basic' && get(contactShadowsMode) === 'on' && shadowTier(renderer) === 'pc')) return;
	if (shadowLevelsLoading) return;
	shadowLevelsLoading = true;
	import('./shadows/shadowLevels.js')
		.then((m) => {
			shadowLevelsMod = m;
			applyEnvironment();
		})
		.catch((err) => console.warn('[shadows] Soft / Far unavailable', err))
		.finally(() => (shadowLevelsLoading = false));
}

// 106 S2b: the switch re-applies (its first call is the stored value: nothing to do yet)
let contactModeSeen = false;
contactShadowsMode.subscribe(() => {
	if (contactModeSeen) applyEnvironment();
	contactModeSeen = true;
});

/** A6: the authored sky/fog/lighting as SAVE data, or NULL when it is the stock
 * studio look — so a default scene saves byte-identical and an older reader sees
 * no field (the scenePostSnapshot precedent). Fog rides inside the preset payload,
 * which is why there is no separate fog field: a custom sky IS a customPreset. */
export function environmentSnapshot() {
	const state = get(environment);
	const rain = driedOut() ? null : rainOf(state.rain); // a scene that dried out saves as a dry one
	const stock =
		(state.preset ?? 'studio') === 'studio' &&
		(state.exposure ?? 1) === 1 &&
		!state.customPreset &&
		!(state.lights ?? []).length &&
		lodBiasOf(state) === 1 &&
		shadowLevelOf(state.shadowLevel) === 'basic' &&
		!stormOf(state.storm) &&
		!looksOf(state) &&
		!windOf(state.wind) &&
		!rain;
	if (stock) return null;
	return {
		preset: state.preset,
		exposure: state.exposure ?? 1,
		customPreset: state.customPreset ?? null,
		lights: state.lights ?? [],
		...(lodBiasOf(state) !== 1 ? { lodBias: lodBiasOf(state) } : {}),
		...(shadowLevelOf(state.shadowLevel) !== 'basic' ? { shadowLevel: shadowLevelOf(state.shadowLevel) } : {}),
		...stormField(state),
		...(looksOf(state) ? { looks: looksOf(state) } : {}),
		...(windOf(state.wind) ? { wind: windOf(state.wind) } : {}),
		...(rain ? { rain } : {}),
		changedAt: state.changedAt ?? 0
	};
}

/** Restore from a save. `replicate` re-broadcasts, so loading a scene into a live
 * room brings its sky along (the jointsRestore precedent).
 * An ABSENT field RESETS to the stock studio look rather than leaving the room's
 * sky alone — a scene load is a whole-world replace, so "the file says nothing"
 * means "the author was at the default", not "keep yours" (see A6).
 * @param {any} payload @param {boolean} [replicate] */
export function environmentRestore(payload, replicate = false) {
	// a restore is an authoritative local write, so it must WIN over whatever
	// changedAt the file happens to carry (an old save's stamp is in the past)
	const state = payload?.preset
		? {
				preset: payload.preset,
				exposure: payload.exposure ?? 1,
				customPreset: customPresetOf(payload.customPreset),
				lights: lightsOf(payload.lights),
				...(lodBiasOf(payload) !== 1 ? { lodBias: lodBiasOf(payload) } : {}),
				...(shadowLevelOf(payload.shadowLevel) !== 'basic' ? { shadowLevel: shadowLevelOf(payload.shadowLevel) } : {}),
				...stormField(payload),
				...(looksOf(payload) ? { looks: looksOf(payload) } : {}),
				...(windOf(payload.wind) ? { wind: windOf(payload.wind) } : {}),
				...(rainOf(payload.rain) ? { rain: rainOf(payload.rain) } : {}),
				changedAt: localStamp()
			}
		: { ...defaultState(), ...(looksOf(payload) ? { looks: looksOf(payload) } : {}), changedAt: localStamp() };
	environment.set(state);
	applyEnvironment();
	if (!replicate) return;
	environmentSync.broadcast({ type: 'environment', ...state });
}

/** Handshake payload */
// a joiner is answered with the room's newest look: the one that waits here, when one does
const environmentSync = createSingletonSync({ type: 'environment', state: () => held ?? get(environment) });

export function environmentState() {
	return environmentSync.message();
}

let started = false;

export function startEnvironment() {
	if (started || typeof window === 'undefined') return;
	started = true;
	registerSystemGroup(ENV_ROOT); // advanced object-list System filter
	loadEnvPresets();
	// 37-hdri: the HDRI layer loads LAZILY (three's HDR/EXR loaders + PMREM stay out of boot)
	import('./hdri/hdriRuntime.js')
		.then((m) => m.installHdriLayer(registerHdriLayer, applyEnvironment))
		.catch((err) => console.warn('[hdri] layer unavailable', err));
	environment.subscribe((state) => {
		try {
			safeStorage.setItem('environment', JSON.stringify(state));
		} catch {}
	});
	// scene/renderer arrive async at boot
	globalScene.subscribe(() => applyEnvironment());
	globalRenderer.subscribe(() => applyEnvironment());
	// entering/leaving a passthrough session swaps the local sky in and out
	passthroughActive.subscribe(() => applyEnvironment());
	skyOverRoom.subscribe(() => applyEnvironment()); // fix-film
	roomLook.subscribe(() => applyEnvironment());
	setPlayLookHandler(playLookPreset); // tpenv-v1: the Set Look Preset node
	// tpenv-v1: leaving Play drops the Set Look Preset layer
	isLocked.subscribe((v) => {
		if (v !== true) clearPlayLook();
	});
	// user lights dim the rig so custom lighting reads properly
	objectsGroup.subscribe((group) => {
		if (!group) return;
		let lights = 0;
		group.traverse((/** @type {any} */ node) => {
			if (node.isLight) lights++;
		});
		const factor = lights > 0 ? 0.25 : 1;
		if (factor !== userLightFactor) {
			userLightFactor = factor;
			applyEnvironment();
		}
	});
}

// here, not in environmentEdit.js: the storage list deletes looks too, and that would make the edit half a file of its own
/** @param {string} name */
export async function deleteEnvPreset(name) {
	if (projectLooksApi) await projectLooksApi.remove(name);
	await idbDelete(PRESET_KEY + name);
	await loadEnvPresets();
	broadcastEnvPresets();
}
