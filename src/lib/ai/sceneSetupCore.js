import { sayTool } from '../agent/toolFamilies.js'; // result-hints-profile
import { stormFrom, STORM_PRESETS } from '../storm/stormPresets.js';
import { resolveLook, stateFromLook, lookFromState, lookNameOf, sanitizeLooks, MAX_LOOKS } from '../tpenvCore.js'; // tpenv-v1
import { windOf, MAX_WIND } from '../wind/windOf.js';
import { FLIGHT_LIMITS, FLIGHT_STYLE_NAMES } from '../flight/flightSettings.js'; // a leaf
// Roadmap 85 H3-H7 — the PURE half of the scene-setup tools (imports nothing; the unit layer runs it).
//
//   set_sky          a look preset, an HDRI sky by name (+ rotation, strength, blur, Sky quality, minimum), the
//                    background colour or gradient, fog (colour + near / far, or a density), exposure
//   set_light        the environment rig's sun and ambient, and the environment lights (add / update / remove)
//   place_spawn      where Play starts: a point (or an object's spot) and the way the player faces
//   set_play_camera  how Play looks: first person (walk or fly) — and the H6 editor OPENING VIEW
//
// The planners take the current payload / state as plain data and return the next one, so the tools stay a thin
// apply + undo + confirm layer over environment.js / scenePhysics.js.

const HEX = /^#[0-9a-f]{6}$/i;

/** @param {any} v */
const finite = (v) => typeof v === 'number' && Number.isFinite(v);
/** @param {any} v @param {number} lo @param {number} hi */
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
/** @param {any} v */
const triple = (v) => Array.isArray(v) && v.length === 3 && v.every(finite);
/** @param {number} n */
const r3 = (n) => Math.round(n * 1000) / 1000;

/**
 * A colour an agent may pass: '#rrggbb', '#rgb' or a CSS name the caller resolves.
 * @param {any} v @param {(name: string) => string | null} [named] @returns {string | null}
 */
export function colorOf(v, named = () => null) {
	if (typeof v !== 'string') return null;
	const s = v.trim();
	if (HEX.test(s)) return s.toLowerCase();
	if (/^#[0-9a-f]{3}$/i.test(s)) return ('#' + s[1] + s[1] + s[2] + s[2] + s[3] + s[3]).toLowerCase();
	return named(s.toLowerCase());
}

/** match a name against a table by key or label, case- and space-blind @param {any} raw @param {Record<string, {label?: string}>} table */
export function findByName(raw, table) {
	if (typeof raw !== 'string' || !raw.trim()) return null;
	const want = raw.trim().toLowerCase().replace(/[\s_-]+/g, '');
	for (const [key, row] of Object.entries(table)) {
		if (key.toLowerCase().replace(/[\s_-]+/g, '') === want) return key;
		if (String(row?.label ?? '').toLowerCase().replace(/[\s_-]+/g, '') === want) return key;
	}
	return null;
}

export const SKY_QUALITY_WORDS = ['auto', 'standard', 'high', 'max'];
/** a FogExp2 density is turned into the linear fog the scene renders: ~98% fogged at 2 / density */
export const DENSITY_FAR = 2;

/** set_sky {storm}: a preset name, fields over a preset, or null = none
 * @param {any} ask @returns {{storm: any, words: string[]} | {error: string}} */
export function planStorm(ask) {
	const keys = ['style', 'intensity', 'rate', 'near', 'far', 'bolts', 'thunder', 'clouds', 'color'];
	const odd = ask && typeof ask === 'object' && !Array.isArray(ask) ? Object.keys(ask).find((k) => !keys.includes(k)) : undefined;
	if (odd !== undefined) return { error: 'storm.' + odd.slice(0, 40) + ': one of ' + keys.join(', ') };
	const storm = stormFrom(ask && typeof ask === 'object' && 'style' in ask ? { ...ask, style: undefined, preset: ask.style } : ask);
	if (storm === undefined) return { error: 'storm: off, ' + Object.keys(STORM_PRESETS).join(', ') + ', or {style, intensity 0-1, rate (strikes a minute), near, far (m), bolts, thunder, clouds 0-1, color}' };
	if (!storm) return { storm, words: ['no storm'] };
	// a style's name says how it is only while nothing else in it was changed (the rate is told anyway); otherwise the numbers do
	const own = typeof ask === 'string' || Object.keys(ask).every((k) => k === 'style' || k === 'rate' || k === 'color');
	const how = own ? 'a ' + (typeof ask === 'string' ? ask : (ask.style ?? 'rolling')) + ' storm with lightning' : 'a custom storm with lightning from ' + Math.round(storm.near) + ' m, strength ' + Math.round(storm.intensity * 100) + ' %';
	return { storm, words: [how + ', ' + storm.rate + ' strikes a minute' + (storm.thunder ? ', thunder' : '')] };
}

/** set_sky's question, in the order it is read: it is cut at a length, so what moves or flashes for everyone comes
 * first and a look's name, which the caller chose, comes after. @param {{storm?: string[], wind?: string[], named?: string[], sky?: string[], rain?: boolean}} w */
export function skyWords({ storm = [], wind = [], named = [], sky = [], rain = false }) {
	const r = rain ? 1 : 0; // planSky names the rain first
	return [...storm, ...wind, ...sky.slice(0, r), ...named, ...sky.slice(r)];
}
/** a look's name in a question @param {string} name */
const shortName = (name) => (name.length > 24 ? name.slice(0, 23) + '…' : name);

/**
 * Plan a set_sky call.
 * @param {any} args
 * @param {{presets: Record<string, any>, hdris: Record<string, any>, payload: any, preset: string, exposure: number,
 *   named?: (name: string) => string | null}} now the current preset key + its payload, the tables
 * @returns {{state: {preset: string, exposure: number, customPreset: any}, words: string[], warnings: string[]} | {error: string}}
 */
export function planSky(args, now) {
	const a = args ?? {};
	const keys = ['preset', 'hdri', 'sky', 'background', 'gradient', 'fog', 'exposure', 'rain', 'groundFade'];
	if (!keys.some((k) => a[k] !== undefined)) return { error: 'nothing to set: give preset, hdri, background, fog, exposure, rain or wind' };
	/** @type {string[]} */
	const words = [];
	/** @type {string[]} */
	const warnings = [];
	if (a.rain !== undefined && a.rain !== null) {
		if (typeof a.rain !== 'object' || Array.isArray(a.rain)) return { error: 'rain: {level 0-1, puddles 0-1, seconds} or null for none' };
		for (const k of ['level', 'puddles', 'dry', 'seconds']) if (a.rain[k] !== undefined && !finite(a.rain[k])) return { error: 'rain.' + k + ' is a number' };
	}
	// how hard it rains is said when the call sets it (level 0 dries everything, whatever the puddles say)
	if (a.rain !== undefined) words.push(a.rain === null || a.rain.level <= 0 ? 'no rain' : a.rain.level === undefined ? 'the rain' : 'rain at ' + Math.round(Math.min(1, a.rain.level) * 100) + ' %');
	let presetKey = now.preset;
	let payload = JSON.parse(JSON.stringify(now.payload ?? {}));
	if (a.preset !== undefined) {
		const key = findByName(a.preset, now.presets);
		if (!key) return { error: 'preset "' + String(a.preset).slice(0, 40) + '": one of ' + Object.keys(now.presets).join(', ') };
		presetKey = key;
		payload = JSON.parse(JSON.stringify(now.presets[key]));
		words.push('the ' + (now.presets[key].label ?? key) + ' look');
	}
	let custom = false;
	// the sky image: a bundled CC0 sky by name, or a library HDR by hash
	const hdriIn = a.hdri ?? a.sky;
	if (hdriIn !== undefined) {
		const spec = hdriIn === null || typeof hdriIn === 'string' ? { name: hdriIn } : hdriIn;
		if (spec === null || spec.name === null || spec.name === 'none') {
			if (payload.hdri) {
				delete payload.hdri;
				custom = true;
				words.push('no sky image');
			}
		} else {
			if (!spec || typeof spec !== 'object') return { error: 'hdri: a sky name (' + Object.keys(now.hdris).join(', ') + ') or {name, rotation, intensity, blur, quality, minQuality, background}' };
			/** @type {Record<string, any>} */
			const next = { ...(payload.hdri ?? {}) };
			if (spec.name !== undefined || spec.hash !== undefined) {
				const hash = typeof spec.hash === 'string' ? spec.hash.replace(/^hash:/, '') : '';
				if (hash) {
					if (!/^[0-9a-f]{16,128}$/.test(hash)) return { error: 'hdri.hash: a library HDR file\'s content hash' };
					if (next.src !== 'hash:' + hash) delete next.name;
					next.src = 'hash:' + hash;
				} else {
					const key = findByName(spec.name, now.hdris);
					if (!key) return { error: 'hdri "' + String(spec.name).slice(0, 40) + '": one of ' + Object.keys(now.hdris).join(', ') + ' (or {hash} of an HDR in the library; never a URL)' };
					next.src = 'bundled:' + key;
					delete next.name;
				}
			}
			if (!next.src) return { error: 'hdri: name a sky first (' + Object.keys(now.hdris).join(', ') + ')' };
			for (const [k, lo, hi] of /** @type {[string, number, number][]} */ ([['rotation', -3600, 3600], ['intensity', 0, 4], ['blur', 0, 1]])) {
				if (spec[k] === undefined) continue;
				if (!finite(spec[k])) return { error: 'hdri.' + k + ' is a number' };
				next[k] = clamp(spec[k], lo, hi);
			}
			if (spec.background !== undefined) next.background = spec.background !== false;
			for (const k of ['quality', 'minQuality']) {
				if (spec[k] === undefined) continue;
				const q = String(spec[k]).toLowerCase();
				const allowed = k === 'quality' ? SKY_QUALITY_WORDS : SKY_QUALITY_WORDS.slice(1);
				if (!allowed.includes(q)) return { error: 'hdri.' + k + ': one of ' + allowed.join(', ') };
				next[k] = q;
			}
			payload.hdri = next;
			custom = true;
			words.push('sky ' + next.src.replace(/^bundled:/, '').replace(/^hash:(.{8}).*/, 'library HDR $1'));
		}
	}
	if (a.background !== undefined) {
		const c = colorOf(a.background, now.named);
		if (!c) return { error: 'background: a colour like "#87ceeb" or "skyblue"' };
		payload.background = c;
		delete payload.gradient;
		if (payload.hdri && a.hdri === undefined && a.sky === undefined) {
			// a flat colour only shows where no sky image covers it
			payload.hdri = { ...payload.hdri, background: false };
			warnings.push('the sky image now lights the scene only, so the colour shows');
		}
		custom = true;
		words.push('background ' + c);
	}
	if (a.gradient !== undefined) {
		if (a.gradient === null) delete payload.gradient;
		else {
			const top = colorOf(a.gradient?.top, now.named);
			const bottom = colorOf(a.gradient?.bottom, now.named);
			if (!top || !bottom) return { error: 'gradient: {"top": colour, "bottom": colour}' };
			payload.gradient = { top, bottom };
			payload.background = payload.background ?? bottom;
			words.push('a gradient sky');
		}
		custom = true;
	}
	if (a.fog !== undefined) {
		if (a.fog === null || a.fog === false) {
			payload.fog = null;
			words.push('no fog');
		} else {
			const f = a.fog;
			if (typeof f !== 'object') return { error: 'fog: {"color": colour, "near": m, "far": m} or {"color": colour, "density": 0.02}, or null for none' };
			/** @type {Record<string, any>} */
			const fog = { ...(payload.fog ?? { color: payload.background ?? '#ffffff', near: 1, far: 50 }) };
			if (f.color !== undefined) {
				const c = colorOf(f.color, now.named);
				if (!c) return { error: 'fog.color: a colour' };
				fog.color = c;
			}
			// 102b-papercuts: a density is REAL exponential fog now (kind distance), or the ground layer (kind height);
			// near / far are still written, as the linear fog an older build falls back to
			if (f.kind !== undefined && !['linear', 'distance', 'height'].includes(f.kind)) return { error: 'fog.kind: linear (near / far), distance (density) or height (density, base, thickness)' };
			if (f.density !== undefined) {
				if (!finite(f.density) || f.density <= 0) return { error: 'fog.density: a number above 0 (0.01 thin, 0.1 thick)' };
				fog.density = r3(clamp(f.density, 0.0005, 1)) || 0.001;
				fog.near = 0;
				fog.far = r3(clamp(DENSITY_FAR / f.density, 1, 20000));
				fog.fit = false;
				if (f.kind === undefined && fog.kind !== 'height') fog.kind = 'distance';
			}
			if (f.kind !== undefined) {
				fog.kind = f.kind;
				if (f.kind !== 'linear' && !(fog.density > 0)) fog.density = 0.02;
			}
			for (const k of ['base', 'thickness']) {
				if (f[k] === undefined) continue;
				if (!finite(f[k]) || (k === 'thickness' && f[k] <= 0)) return { error: 'fog.' + k + (k === 'base' ? ' is the ground height in metres' : ' is metres above 0') };
				fog[k] = r3(clamp(f[k], k === 'base' ? -10000 : 0.1, 10000));
				if (f.kind === undefined) fog.kind = 'height';
			}
			if (fog.kind === 'height') {
				if (!finite(fog.base)) fog.base = 0;
				if (!(fog.thickness > 0)) fog.thickness = 6;
			}
			for (const k of ['near', 'far']) {
				if (f[k] === undefined) continue;
				if (f.kind === undefined && f.density === undefined) fog.kind = 'linear';
				if (!finite(f[k]) || f[k] < 0) return { error: 'fog.' + k + ' is metres (0 or more)' };
				fog[k] = r3(clamp(f[k], 0, 20000));
				fog.fit = false;
			}
			if (fog.far <= fog.near) return { error: 'fog: far must be beyond near' };
			payload.fog = fog;
			words.push(
				fog.kind === 'height'
					? 'ground fog ' + fog.color + ' density ' + fog.density + ', ' + fog.thickness + ' m thick from ' + fog.base + ' m'
					: fog.kind === 'distance'
						? 'fog ' + fog.color + ' density ' + fog.density
						: 'fog ' + fog.color + ' ' + fog.near + '-' + fog.far + ' m'
			);
		}
		custom = true;
	}
	let exposure = now.exposure;
	if (a.groundFade !== undefined) {
		if (!finite(a.groundFade)) return { error: 'groundFade: 0 (the ground ends in a hard line) to 1 (it runs out into the sky)' };
		if (!payload.ground?.color) return { error: 'groundFade: this look has no ground of its own' };
		payload.ground = { ...payload.ground, fade: clamp(a.groundFade, 0, 1) };
		custom = true;
		words.push('the ground fading into the sky at ' + Math.round(payload.ground.fade * 100) + ' %');
	}
	if (a.exposure !== undefined) {
		if (!finite(a.exposure)) return { error: 'exposure: a number (1 = normal, 0.5 darker, 2 brighter)' };
		exposure = clamp(a.exposure, 0.1, 4);
		words.push('exposure ' + exposure);
	}
	if (custom) {
		payload.label = 'Custom';
		return { state: { preset: 'custom', exposure, customPreset: payload }, words, warnings };
	}
	return { state: { preset: presetKey, exposure, customPreset: presetKey === 'custom' ? payload : null }, words, warnings };
}

export const ENV_LIGHT_KINDS = ['directional', 'point', 'hemisphere'];
export const MAX_ENV_LIGHTS = 8;

/** @param {any} spec @param {string} where @param {(name: string) => string | null} [named] @returns {{patch: Record<string, any>} | {error: string}} */
function lightPatch(spec, where, named) {
	/** @type {Record<string, any>} */
	const patch = {};
	if (spec.color !== undefined) {
		const c = colorOf(spec.color, named);
		if (!c) return { error: where + '.color: a colour' };
		patch.color = c;
	}
	if (spec.groundColor !== undefined) {
		const c = colorOf(spec.groundColor, named);
		if (!c) return { error: where + '.groundColor: a colour' };
		patch.groundColor = c;
	}
	if (spec.intensity !== undefined) {
		if (!finite(spec.intensity) || spec.intensity < 0) return { error: where + '.intensity: 0 or more' };
		patch.intensity = clamp(spec.intensity, 0, 50);
	}
	if (spec.position !== undefined) {
		if (!triple(spec.position)) return { error: where + '.position: [x, y, z]' };
		patch.position = spec.position.map(r3);
	}
	return { patch };
}

/** 106: the scene Shadow quality levels set_light takes (shadowLevelCore's SHADOW_LEVELS, kept here as data so this
 * core stays import-free) */
export const SHADOW_QUALITIES = ['off', 'basic', 'soft', 'far'];
/** a light object's own words (create_objects: low / medium / high), read as the scene's @type {Record<string, string>} */
const SHADOW_ALIASES = { low: 'basic', medium: 'soft', high: 'far' };

/**
 * Plan a set_light call.
 * @param {any} args {sun?: {color, intensity, direction | position} | null, ambient?: {sky, ground, intensity} | null,
 *   add?: [{kind, color, intensity, position, groundColor}], update?: [{id, ...}], remove?: [ids], shadowQuality?: off|basic|soft|far}
 * @param {{payload: any, preset: string, lights: any[], exposure: number, newId: () => string, named?: (name: string) => string | null}} now
 * @returns {{state: {preset: string, exposure: number, customPreset: any, lights: any[], shadowLevel?: string}, added: string[], words: string[]} | {error: string}}
 */
export function planLight(args, now) {
	if (SHADOW_ALIASES[args?.shadowQuality]) args = { ...args, shadowQuality: SHADOW_ALIASES[args.shadowQuality] };
	// 2.0 AGEN-12: one path makes a light, one changes it; a call that came here for a lamp is told where
	const lampIsObject = () => 'a lamp or spot in the scene is an object: ' + sayTool('create_objects') + ' kind light makes it, ' + sayTool('update_objects') + ' changes it';
	const a = args ?? {};
	if (!['sun', 'ambient', 'add', 'update', 'remove', 'shadowQuality'].some((k) => a[k] !== undefined)) return { error: 'nothing to set: give sun, ambient, add, update, remove or shadowQuality (' + lampIsObject() + ')' };
	// 106: the scene's Shadow quality (Configure Scene ▸ Lights); basic = stored as absent, like the row
	if (a.shadowQuality !== undefined && !SHADOW_QUALITIES.includes(a.shadowQuality)) return { error: 'shadowQuality: one of ' + SHADOW_QUALITIES.join(', ') };
	const payload = JSON.parse(JSON.stringify(now.payload ?? {}));
	let lights = JSON.parse(JSON.stringify(now.lights ?? []));
	/** @type {string[]} */
	const words = [];
	/** @type {string[]} */
	const added = [];
	let custom = false;
	if (a.sun !== undefined) {
		if (a.sun === null || a.sun === false) {
			payload.sun = null;
			words.push('no sun');
		} else {
			const p = lightPatch(a.sun, 'sun', now.named);
			if ('error' in p) return p;
			const sun = { color: '#ffffff', intensity: 1.5, position: [8, 14, 6], ...(payload.sun ?? {}), ...p.patch };
			if (a.sun.direction !== undefined) {
				// the direction the light TRAVELS (down and away); the rig sun sits opposite it
				if (!triple(a.sun.direction) || a.sun.direction.every((/** @type {number} */ n) => n === 0)) return { error: 'sun.direction: [x, y, z], the way the light shines (y below 0)' };
				const [x, y, z] = a.sun.direction;
				const len = Math.hypot(x, y, z);
				const dist = Math.max(10, Math.hypot(...(/** @type {number[]} */ (sun.position))));
				sun.position = [r3((-x / len) * dist), r3((-y / len) * dist), r3((-z / len) * dist)];
				if (sun.position[1] <= 0) return { error: 'sun.direction: a sun shines downward (its y must be below 0)' };
			}
			payload.sun = sun;
			words.push('the sun');
		}
		custom = true;
	}
	if (a.ambient !== undefined) {
		if (a.ambient === null || a.ambient === false) {
			payload.hemi = null;
			words.push('no ambient light');
		} else {
			const spec = a.ambient;
			/** @type {Record<string, any>} */
			const hemi = { sky: '#ffffff', ground: '#4c525c', intensity: 1, ...(payload.hemi ?? {}) };
			for (const [k, key] of [['sky', 'sky'], ['color', 'sky'], ['ground', 'ground'], ['groundColor', 'ground']]) {
				if (spec[k] === undefined) continue;
				const c = colorOf(spec[k], now.named);
				if (!c) return { error: 'ambient.' + k + ': a colour' };
				hemi[key] = c;
			}
			if (spec.intensity !== undefined) {
				if (!finite(spec.intensity) || spec.intensity < 0) return { error: 'ambient.intensity: 0 or more' };
				hemi.intensity = clamp(spec.intensity, 0, 20);
			}
			payload.hemi = hemi;
			words.push('the ambient light');
		}
		custom = true;
	}
	for (const [i, spec] of (Array.isArray(a.add) ? a.add : []).entries()) {
		const kind = String(spec?.kind ?? 'point').toLowerCase();
		if (!ENV_LIGHT_KINDS.includes(kind)) return { error: 'add[' + i + '].kind: one of ' + ENV_LIGHT_KINDS.join(', ') + ' (spot / area lights are objects: ' + sayTool('create_objects') + ' kind light)' };
		const p = lightPatch(spec, 'add[' + i + ']', now.named);
		if ('error' in p) return p;
		const id = now.newId();
		lights.push({ id, kind, color: '#ffffff', ...(kind === 'hemisphere' ? { groundColor: '#444444' } : {}), intensity: 1, position: [4, 8, 2], ...p.patch });
		added.push(id);
	}
	if (added.length) words.push('add ' + added.length + ' environment light' + (added.length === 1 ? '' : 's'));
	for (const [i, spec] of (Array.isArray(a.update) ? a.update : []).entries()) {
		const at = lights.findIndex((/** @type {any} */ l) => l.id === spec?.id);
		if (at < 0) return { error: 'update[' + i + ']: no environment light "' + String(spec?.id ?? '').slice(0, 20) + '" (' + sayTool('get_environment') + ' lists them; ' + lampIsObject() + ')' };
		const p = lightPatch(spec, 'update[' + i + ']', now.named);
		if ('error' in p) return p;
		lights[at] = { ...lights[at], ...p.patch };
		words.push('adjust light ' + lights[at].id);
	}
	if (Array.isArray(a.remove) && a.remove.length) {
		const drop = new Set(a.remove.map(String));
		const missing = [...drop].filter((id) => !lights.some((/** @type {any} */ l) => l.id === id));
		if (missing.length) return { error: 'remove: no environment light ' + missing.join(', ') };
		lights = lights.filter((/** @type {any} */ l) => !drop.has(l.id));
		words.push('remove ' + drop.size + ' environment light' + (drop.size === 1 ? '' : 's'));
	}
	if (lights.length > MAX_ENV_LIGHTS) return { error: 'at most ' + MAX_ENV_LIGHTS + ' environment lights (more lights = objects: ' + sayTool('create_objects') + ' kind light)' };
	if (custom) payload.label = 'Custom';
	if (a.shadowQuality !== undefined) words.push(a.shadowQuality + ' shadows');
	const shadow = a.shadowQuality !== undefined ? { shadowLevel: a.shadowQuality === 'basic' ? undefined : a.shadowQuality } : {};
	return {
		state: custom ? { preset: 'custom', exposure: now.exposure, customPreset: payload, lights, ...shadow } : { preset: now.preset, exposure: now.exposure, customPreset: now.preset === 'custom' ? payload : null, lights, ...shadow },
		added,
		words
	};
}

/** three's yaw (rotation.y; 0 faces -Z) of a look from `from` toward `to` @param {number[]} from @param {number[]} to */
export function yawToward(from, to) {
	return Math.atan2(-(to[0] - from[0]), -(to[2] - from[2]));
}

/**
 * Plan a place_spawn call.
 * @param {any} args {position?: [x,y,z], at?: point from an object (the tool resolves it), yaw? (radians), facing?: [x,y,z], clear?: true}
 * @returns {{spawn: {position: number[], yaw: number} | null} | {error: string}}
 */
export function planSpawn(args) {
	const a = args ?? {};
	if (a.clear === true || a.position === null) return { spawn: null };
	const pos = a.position ?? a.at;
	if (!triple(pos)) return { error: 'position: [x, y, z] where the player\'s feet go (or object: a uuid to stand on)' };
	if (pos.some((/** @type {number} */ n) => Math.abs(n) > 100000)) return { error: 'position: too far out' };
	let yaw = 0;
	if (a.facing !== undefined) {
		if (!triple(a.facing)) return { error: 'facing: [x, y, z], a point the player looks toward' };
		if (a.facing[0] === pos[0] && a.facing[2] === pos[2]) return { error: 'facing: a point away from the spawn' };
		yaw = yawToward(pos, a.facing);
	} else if (a.yaw !== undefined) {
		if (!finite(a.yaw)) return { error: 'yaw: radians (0 faces -Z, the way a new scene looks)' };
		yaw = a.yaw;
	} else if (a.yawDegrees !== undefined) {
		if (!finite(a.yawDegrees)) return { error: 'yawDegrees: a number' };
		yaw = (a.yawDegrees * Math.PI) / 180;
	}
	const pi = Math.PI;
	yaw = ((((yaw + pi) % (2 * pi)) + 2 * pi) % (2 * pi)) - pi;
	return { spawn: { position: pos.map(r3), yaw: r3(yaw) } };
}

/** the start rules (startSettings.START_RULES; restated: this file imports nothing, the unit layer holds them equal) */
export const START_RULE_WORDS = ['ring', 'slots', 'random', 'team'];
/** the most start points one place_spawn call marks */
export const MAX_START_POINT_ROWS = 64;

/**
 * roadmap 112: plan the START RULE half of a place_spawn call: `points` (objects to mark as start points, or to
 * unmark) and `rule` / `teams` / `fall` (the scene's play.starts). Absent keys plan nothing.
 * @param {any} args {points?: [{object, team?, order?, remove?}], rule?, teams?, fall?}
 * @param {{rule: string, teams: number, fall: number | null}} now the scene's start settings as they are
 * @returns {{points: {object: string, mark: true | {team?: number, order?: number} | null}[],
 *   starts: {rule: string, teams: number, fall: number | null} | undefined} | {error: string}}
 */
export function planStarts(args, now) {
	const a = args ?? {};
	/** @type {{object: string, mark: any}[]} */
	const points = [];
	if (a.points !== undefined) {
		if (!Array.isArray(a.points) || a.points.length > MAX_START_POINT_ROWS) return { error: 'points: a list of up to ' + MAX_START_POINT_ROWS + ' {object: uuid, team?: 1-8, order?: number, remove?: true}' };
		for (const row of a.points) {
			const object = typeof row === 'string' ? row : row?.object;
			if (typeof object !== 'string' || !object) return { error: 'points: each row needs object (a uuid from list_scene)' };
			if (row?.remove === true) {
				points.push({ object, mark: null });
				continue;
			}
			/** @type {any} */
			const mark = {};
			if (row?.team !== undefined && row.team !== 0 && row.team !== null) {
				if (!Number.isInteger(row.team) || row.team < 1 || row.team > 8) return { error: 'points: team is 1 to 8 (0 or absent = any team)' };
				mark.team = row.team;
			}
			if (row?.order !== undefined && row.order !== null) {
				if (!finite(row.order)) return { error: 'points: order is a number (lowest first)' };
				mark.order = row.order;
			}
			points.push({ object, mark: Object.keys(mark).length ? mark : true });
		}
	}
	/** @type {any} */
	let starts;
	if (a.rule !== undefined || a.teams !== undefined || a.fall !== undefined) {
		starts = { ...now };
		if (a.rule !== undefined) {
			if (!START_RULE_WORDS.includes(a.rule)) return { error: 'rule: ' + START_RULE_WORDS.join(' | ') };
			starts.rule = a.rule;
		}
		if (a.teams !== undefined) {
			if (!Number.isInteger(a.teams) || a.teams < 2 || a.teams > 8) return { error: 'teams: 2 to 8' };
			starts.teams = a.teams;
		}
		if (a.fall !== undefined) {
			if (a.fall !== null && !(finite(a.fall) && a.fall < 0 && a.fall >= -10000)) return { error: 'fall: a height below 0 (metres; the default is -50), or null for no fall respawn' };
			starts.fall = a.fall;
		}
	}
	return { points, starts };
}

/** the eye height above a spawn's feet (playSpawn.SPAWN_EYE) */
export const SPAWN_EYE = 1.7;

/**
 * The H6 opening view: an explicit pose, from the spawn, or a frame of the scene's bounds.
 * @param {any} raw {position, target} | 'spawn' | 'frame' | null
 * @param {{spawn: {position: number[], yaw: number} | null, bounds: {center: number[], radius: number} | null}} ctx
 * @returns {{view: {position: number[], target: number[]} | null} | {error: string}}
 */
export function planOpeningView(raw, ctx) {
	if (raw === null || raw === false || raw === 'none') return { view: null };
	if (raw === 'spawn') {
		if (!ctx.spawn) return { error: 'openingView "spawn": there is no spawn yet (game_setup spawn first)' };
		const [x, y, z] = ctx.spawn.position;
		const yaw = ctx.spawn.yaw;
		// a step behind and above the player's eye, looking where they look
		const eye = [x + Math.sin(yaw) * 2.5, y + SPAWN_EYE + 0.8, z + Math.cos(yaw) * 2.5];
		const target = [x - Math.sin(yaw) * 4, y + SPAWN_EYE * 0.6, z - Math.cos(yaw) * 4];
		return { view: { position: eye.map(r3), target: target.map(r3) } };
	}
	if (raw === 'frame') {
		if (!ctx.bounds) return { error: 'openingView "frame": the scene is empty' };
		const { center, radius } = ctx.bounds;
		const d = Math.max(radius, 1) * 2.4;
		const dir = [0.6, 0.55, 0.85];
		const len = Math.hypot(...dir);
		return { view: { position: center.map((c, i) => r3(c + (dir[i] / len) * d)), target: center.map(r3) } };
	}
	if (raw && typeof raw === 'object' && triple(raw.position)) {
		const target = raw.target === undefined ? [0, 0, 0] : raw.target;
		if (!triple(target)) return { error: 'openingView.target: [x, y, z]' };
		if (raw.position.every((/** @type {number} */ n, /** @type {number} */ i) => n === target[i])) return { error: 'openingView: the camera cannot stand on its target' };
		return { view: { position: raw.position.map(r3), target: target.map(r3) } };
	}
	return { error: 'openingView: {"position": [x,y,z], "target": [x,y,z]}, "spawn", "frame", or null to forget it' };
}

export const PLAY_CAMERA_MODES = ['first', 'third', 'side', 'top', 'kart', 'glide', 'orbit', 'fixed', 'none'];
/** 92-input GC4: the words an agent (or a person) uses for the views */
const PLAY_CAMERA_ALIASES = { 'third-person': 'third', thirdperson: 'third', 'side-scroller': 'side', sidescroller: 'side', platformer: 'side', '2d': 'side', 'top-down': 'top', topdown: 'top', overhead: 'top', 'first-person': 'first', car: 'kart', drive: 'kart', driving: 'kart', racing: 'kart', vehicle: 'kart', bird: 'glide', eagle: 'glide', gliding: 'glide', flight: 'glide' };
/** each view's tunables an agent may set, with their limits (the node card's ranges) */
/** the kart's own numbers (metres per second, m/s^2, radians per second): the Character Controller card's drive rows */
const KART_FIELDS = /** @type {[string, number, number][]} */ ([['topSpeed', 1, 60], ['accel', 1, 60], ['turnRate', 0.3, 6]]);
/** the glide's own numbers (metres per second, radians per second): the card's glide rows */
const GLIDE_FIELDS = /** @type {[string, number, number][]} */ ([['cruise', ...FLIGHT_LIMITS.cruise], ['turnRate', ...FLIGHT_LIMITS.turnRate], ['lean', ...FLIGHT_LIMITS.lean], ['widen', ...FLIGHT_LIMITS.widen]]);
const PLAY_VIEW_FIELDS = /** @type {[string, number, number][]} */ ([['distance', 0.5, 60], ['height', -2, 10], ['lookAhead', 0, 10], ['angle', 15, 90], ['minZoom', 0.5, 60], ['maxZoom', 0.5, 120]]);

/** what the app cannot do yet, said so an agent can take the route that works today */
export const PLAY_CAMERA_LATER =
	'is not a Play camera this build has. Play cameras: first (the player\'s own eyes), third (behind the player), side (a side-scroller), top (top-down), kart (the player drives, seen from behind) and glide (the player is a gliding bird). To drive an object of the scene, a Possess Object node (camera chase / orbit) on an On Play start or a key does it; for a fixed shot, put a camera object in the scene and a Start camera node look through it.';

/**
 * Plan the Character Controller a play camera is.
 * @param {any} args {mode, walk?: boolean (default true), speed?, jumpHeight?, eyeHeight?, gravity?,
 *   distance?, height?, lookAhead?, angle?, minZoom?, maxZoom?, collide?, bird? (glide: an object's uuid)}
 * @returns {{controller: Record<string, any> | null, words: string, warnings?: string[]} | {later: string} | {error: string}}
 */
export function planPlayCamera(args) {
	const raw = String(args?.mode ?? '').toLowerCase();
	const mode = /** @type {Record<string, string>} */ (PLAY_CAMERA_ALIASES)[raw] ?? raw;
	if (!PLAY_CAMERA_MODES.includes(mode)) return { error: 'mode: one of first, third, side, top, kart, glide, none' };
	if (mode === 'none') return { controller: null, words: 'the default Play camera' };
	if (mode === 'orbit' || mode === 'fixed') return { later: '"' + mode + '" ' + PLAY_CAMERA_LATER };
	// a kart is the player driving, seen from behind: a third view on a Character Controller in drive mode
	const kart = mode === 'kart';
	// a bird: the third view, with the flight's own camera, on a Character Controller in glide mode
	const glide = mode === 'glide';
	const camera = kart || glide ? 'third' : mode;
	// a side-scroller or a top-down game walks: flying past the plane or the view makes no game
	const fly = !kart && !glide && mode !== 'side' && mode !== 'top' && (args?.fly === true || args?.walk === false);
	/** @type {Record<string, any>} */
	const controller = { mode: glide ? 'glide' : kart ? 'drive' : fly ? 'fly' : 'walk', speed: 0.1, jumpHeight: kart ? 0 : 1.2, eyeHeight: 1.7, gravity: true, camera, ...(kart ? { distance: 6, height: 1 } : glide ? { distance: 5.5, height: 1.6 } : {}) };
	/** what was asked outside its range, said back so the caller knows the number in force @type {string[]} */
	const warnings = [];
	const take = (/** @type {string} */ k, /** @type {number} */ lo, /** @type {number} */ hi) => {
		if (args?.[k] === undefined) return null;
		if (!finite(args[k])) return { error: k + ' is a number' };
		controller[k] = r3(clamp(args[k], lo, hi));
		if (controller[k] !== r3(args[k])) warnings.push(k + ' ' + args[k] + ' is outside ' + lo + ' to ' + hi + (k === 'speed' ? ' (metres per 1/60 s: 0.1 = 6 m/s)' : k === 'jumpHeight' || k === 'eyeHeight' ? ' m' : '') + ', so ' + controller[k] + ' was used');
		return null;
	};
	for (const [k, lo, hi] of /** @type {[string, number, number][]} */ ([['speed', 0.01, 1], ['jumpHeight', 0, 5], ['eyeHeight', 0.2, 3]])) {
		const bad = take(k, lo, hi);
		if (bad) return bad;
	}
	if (kart)
		for (const [k, lo, hi] of KART_FIELDS) {
			const bad = take(k, lo, hi);
			if (bad) return bad;
		}
	if (glide) {
		for (const [k, lo, hi] of GLIDE_FIELDS) {
			const bad = take(k, lo, hi);
			if (bad) return bad;
		}
		if (args?.style !== undefined) {
			if (!FLIGHT_STYLE_NAMES.includes(args.style)) return { error: 'style: one of ' + FLIGHT_STYLE_NAMES.join(', ') };
			controller.style = args.style;
		}
		// the object the player looks like: an id (the caller looked it up), '' = the avatar again
		if (args?.bird !== undefined) controller.target = String(args.bird ?? '');
		for (const k of ['help', 'tricks']) if (args?.[k] !== undefined) controller[k] = args[k] !== false;
		if (args?.calm !== undefined) controller.calm = args.calm === true;
	}
	if (args?.gravity !== undefined) controller.gravity = args.gravity !== false;
	if (camera !== 'first') {
		for (const [k, lo, hi] of PLAY_VIEW_FIELDS) {
			const bad = take(k, lo, hi);
			if (bad) return bad;
		}
		if (args?.collide !== undefined) controller.collide = args.collide !== false;
	}
	if (glide) return { controller, words: 'a gliding bird (height is speed), seen from behind', ...(warnings.length ? { warnings } : {}) };
	if (kart) return { controller, words: 'a kart (the player drives, seen from behind)', ...(warnings.length ? { warnings } : {}) };
	const words = { first: 'first person', third: 'third person (behind the player)', side: 'a side-scroller', top: 'top-down' }[mode];
	return { controller, words: words + ', ' + controller.mode + 'ing', ...(warnings.length ? { warnings } : {}) };
}

/**
 * set_sky's `wind`: a preset name, {strength, direction, gust} over the wind now, or null for still air. Out of range
 * is refused with the range, never clamped.
 * @param {any} v @param {any} now the scene's wind @param {Record<string, any>} presets WIND_PRESETS (in the wind's lazy file)
 * @returns {{wind: any, words: string} | {error: string}}
 */
export function planWind(v, now, presets) {
	const cur = windOf(now);
	/** @type {any} */
	let wind = null;
	if (typeof v === 'string') {
		const key = v.trim().toLowerCase();
		if (!Object.hasOwn(presets, key)) return { error: 'wind "' + v.slice(0, 40) + '": one of ' + Object.keys(presets).join(', ') + ', or {strength, direction, gust}' };
		const p = presets[key];
		wind = p && { ...p, direction: cur?.direction ?? p.direction };
	} else if (v !== null) {
		if (typeof v !== 'object' || Array.isArray(v)) return { error: 'wind: a preset name, {strength, direction, gust} or null for still air' };
		const range = /** @type {Record<string, [number, number, string]>} */ ({ strength: [0, MAX_WIND, 'm/s'], direction: [-180, 180, 'degrees it blows toward (0 = +x, 90 = -z)'], gust: [0, 1, ''] });
		for (const k of Object.keys(v)) {
			if (!Object.hasOwn(range, k)) return { error: 'wind.' + k.slice(0, 40) + ': not a wind field (strength, direction, gust)' };
			const [lo, hi, unit] = range[k];
			if (typeof v[k] !== 'number' || !(v[k] >= lo && v[k] <= hi)) return { error: ('wind.' + k + ': ' + lo + ' to ' + hi + ' ' + unit).trim() };
		}
		wind = windOf({ ...(cur ?? presets.breeze), ...v });
	}
	return { wind, words: wind ? 'wind ' + wind.strength + ' m/s toward ' + wind.direction + '°, gusts ' + Math.round(wind.gust * 100) + ' %' : 'no wind' };
}

/**
 * tpenv-v1: set_sky's named looks. `preset` may name a scene or project look (scene > project > built-in; a
 * built-in stays planSky's own), `saveLook` saves the result as a scene look. Returns the look's state to plan
 * from (null = the current one), the args left for planSky, and the scene's next looks (when saving).
 * @param {any} args
 * @param {{scene?: Record<string, any> | null, project?: Record<string, any> | null, builtins: Record<string, any>}} layers
 * @returns {{base: any, rest: any, words: string[], saveAs: string | null, more: boolean} | {error: string}}
 */
export function planNamedLook(args, layers) {
	const a = { ...(args ?? {}) };
	/** @type {string[]} */
	const words = [];
	/** @type {string | null} */
	let saveAs = null;
	if (a.saveLook !== undefined) {
		saveAs = lookNameOf(a.saveLook);
		if (!saveAs) return { error: 'saveLook: a look name (1-60 characters)' };
		const held = Object.keys(layers.scene ?? {});
		if (!held.some((k) => k.toLowerCase() === saveAs?.toLowerCase()) && held.length >= MAX_LOOKS) return { error: 'saveLook: the scene already holds ' + MAX_LOOKS + ' looks' };
		delete a.saveLook;
		words.push('save it as the look "' + shortName(saveAs) + '"');
	}
	let base = null;
	if (typeof a.preset === 'string') {
		const hit = resolveLook(a.preset, layers);
		if (hit && hit.from !== 'builtin') {
			base = stateFromLook(hit.look, layers.builtins);
			delete a.preset;
			words.unshift('the ' + hit.from + ' look "' + shortName(hit.name) + '"');
		}
	}
	// planSky runs when there is more to set, or when nothing named was asked (it then says what to give)
	const more = ['preset', 'hdri', 'sky', 'background', 'gradient', 'fog', 'exposure', 'rain', 'groundFade'].some((k) => a[k] !== undefined) || (!base && !saveAs && a.storm === undefined);
	return { rest: a, base, words, saveAs, more };
}

/**
 * tpenv-v1: the scene's looks after saving `state` as `name` (an existing name, case ignored, is replaced).
 * @param {Record<string, any> | null | undefined} looks @param {string} name @param {any} state
 */
export function looksWithSaved(looks, name, state) {
	/** @type {Record<string, any>} */
	const next = {};
	for (const [k, v] of Object.entries(looks ?? {})) if (k.toLowerCase() !== name.toLowerCase()) next[k] = v;
	next[name] = lookFromState(state);
	return sanitizeLooks(next);
}
