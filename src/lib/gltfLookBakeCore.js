// gltf-bake-export: the pure half of "Bake looks into textures" (glTF / GLB export keeps what you see).
// What a slot needs baked, the size, the emissive decode, how the export material is filled, and the summary
// line. No three, no DOM: the unit test drives it (tests/unit/gltfLookBakeCore.test.js).
//
// The light model it mirrors (three's physical material): a baked light map adds `light × intensity` to the
// indirect irradiance, which the diffuse lobe turns into `irradiance / π × albedo × (1 − metalness)`, and the
// AO map scales that indirect part. A glTF has no light map, but its emissive does exactly that job (it adds to
// what the surface sends out), so the baked light leaves as emissive, the AO as the occlusion texture.

/** the export texture sides offered (1024 default; 2048 on a desktop, the only place a bake runs) */
export const LOOK_BAKE_SIZES = [1024, 2048];
export const LOOK_BAKE_SIZE = 1024;
export const LOOK_BAKE_MAX = 2048;

/** @param {unknown} v @returns {number} 1024 or 2048 */
export function lookBakeSize(v) {
	return Number(v) === LOOK_BAKE_MAX ? LOOK_BAKE_MAX : LOOK_BAKE_SIZE;
}

/** the line a phone (or a headset) gets: the bake path runs on a desktop only */
export const LOOK_BAKE_DESKTOP_ONLY = 'Baking looks into textures works on a desktop only, so this file carries plain materials.';
export const LOOK_BAKE_NO_UV = 'no UVs to bake into; unwrap it first';

/**
 * What one material slot needs for the export. `shader` = a shader graph or own GLSL draws it; `light` = it shows
 * this scene's baked light (Bake light). Light probes are runtime only: nothing of them is carried.
 * @param {{shader?: boolean, light?: boolean}} f @returns {{shader: boolean, light: boolean} | null} null = export as is
 */
export function lookBakeNeeds(f) {
	const shader = !!f.shader;
	const light = !!f.light;
	return shader || light ? { shader, light } : null;
}

/** sRGB encode of one linear value 0..1 @param {number} c */
export function linearToSrgb(c) {
	const x = Math.min(1, Math.max(0, c));
	return x <= 0.0031308 ? x * 12.92 : 1.055 * Math.pow(x, 1 / 2.4) - 0.055;
}

/**
 * The light pass writes linear emissive as `e / (1 + e)` (it can pass 1). Decode it IN PLACE into an sRGB image
 * scaled to its own brightest pixel, and say that scale. Pixels with alpha 0 (no triangle) stay as they are.
 * @param {Uint8Array | Uint8ClampedArray} px RGBA @returns {{strength: number}} 0 = nothing glows
 */
export function decodeEmissive(px) {
	let max = 0;
	const top = 254.5 / 255; // x = 1 would be infinite light
	for (let i = 0; i < px.length; i += 4) {
		if (!px[i + 3]) continue;
		for (let k = 0; k < 3; k++) {
			const x = Math.min(top, px[i + k] / 255);
			const v = x / (1 - x);
			if (v > max) max = v;
		}
	}
	if (max < 1e-4) return { strength: 0 };
	for (let i = 0; i < px.length; i += 4) {
		if (!px[i + 3]) continue;
		for (let k = 0; k < 3; k++) {
			const x = Math.min(top, px[i + k] / 255);
			px[i + k] = Math.round(linearToSrgb(x / (1 - x) / max) * 255);
		}
	}
	return { strength: max };
}

/**
 * The fields the export copy of a material takes. `albedo` = the shader's colour bake (the base colour stays the
 * factor, as the in-app bake leaves it); `emissive` = the baked light (with the material's own glow folded in);
 * `ao` = the baked AO in the object's own UVs. The scene's light map never reaches the file.
 * @param {{albedo?: any, emissive?: {map: any, strength: number} | null, ao?: any, aoIntensity?: number, bakedAo?: boolean}} b
 * @returns {Record<string, any>}
 */
export function exportMaterialFields(b) {
	/** @type {Record<string, any>} */
	const f = { lightMap: null };
	if (b.albedo) f.map = b.albedo;
	if (b.emissive) {
		const s = b.emissive.strength;
		f.emissiveMap = s > 0 ? b.emissive.map : null;
		// at most 1: the factor carries it (no extension); past 1: KHR_materials_emissive_strength
		f.emissive = s > 1 ? [1, 1, 1] : [s, s, s];
		f.emissiveIntensity = s > 1 ? s : 1;
	}
	// a bake's AO lives on the bake channel: the export takes its copy in UV0, or nothing
	if (b.bakedAo) {
		f.aoMap = b.ao ?? null;
		f.aoMapIntensity = b.ao ? (Number.isFinite(b.aoIntensity) ? b.aoIntensity : 1) : 1;
	}
	return f;
}

/**
 * The summary line after a bake: what was baked, and every object left as it was with the reason. Names are
 * the objects' own; three at most, then a count.
 * @param {{baked: number, skipped: {name: string, why: string}[]}} r @returns {string | null}
 */
export function lookBakeSummary(r) {
	const skipped = r.skipped ?? [];
	if (!r.baked && !skipped.length) return null;
	const parts = [];
	if (r.baked) parts.push('Baked the look of ' + r.baked + (r.baked === 1 ? ' object' : ' objects') + ' into textures.');
	if (skipped.length) {
		const shown = skipped.slice(0, 3).map((s) => '"' + (s.name || 'Unnamed') + '" (' + s.why + ')');
		const more = skipped.length - shown.length;
		parts.push('Exported as plain materials: ' + shown.join(', ') + (more > 0 ? ' and ' + more + ' more' : '') + '.');
	}
	return parts.join(' ');
}

/** the progress row's text @param {number} done @param {number} total */
export function lookBakeProgress(done, total) {
	return 'Baking looks into textures for the export: ' + Math.min(total, done + 1) + ' / ' + total + '…';
}
