// WETNESS IN THREE'S OWN PHYSICAL SHADER (a lazy chunk: wetRuntime.js). One block at the end of
// `lights_physical_fragment`, under `#ifdef TP_WET`, so only a material the runtime marked (`material.defines`) runs it
// and everything else compiles exactly as before. Because the block lives in the CHUNK and not in an
// onBeforeCompile, it composes with every user of that hook (terrain paint, shader graphs, vertex deformers, bakes)
// and needs no material clone: kit batches stay batches.
//
// The numbers are one Float32Array (UniformsUtils.clone hands a typed array on by reference, as fogShader.js uses),
// and the shelter map sits in a plain-object struct for the same reason. World position and normal come from the view-space
// ones, so instancing, skinning and displacement need nothing.
//
// The look: water fills the pores, so a rough surface turns darker and more saturated and a metal does not; the film
// itself is the clearcoat lobe on the UNPERTURBED normal (flat water over a bumpy base). Standing water gathers on
// near-level parts in the low spots of a noise, with rain rings; steep faces get running streaks.
import * as THREE from 'three';

/** vec4s: 0 = film, pool, time, rain now | 1 = shelter centre x, centre z, 1 / size, on | 2 = shelter bottom y, height, 0, 0
 * 3..6 = the zones (centre, radius) | 7 = their strengths (above 0 wets, below 0 dries, 0 = no zone) */
export const WET = new Float32Array(8 * 4);
/** @type {{ map: any }} */
export const WET_MAP = { map: null };
/** the ground's mirror picture (wetMirror.js): mat4 lookup, then vec4 eye + on, then the ground's height */
export const MIRROR = new Float32Array(6 * 4);
/** @type {{ map: any }} */
export const MIRROR_MAP = { map: null };

const PARS = /* glsl */ `
#ifdef TP_WET
uniform vec4 tpWet[8];
struct TpWetMap { sampler2D map; };
uniform TpWetMap tpWetMap;
#ifdef TP_WET_MIRROR
	uniform vec4 tpMirror[6];
	uniform TpWetMap tpMirrorMap;
	// a light too bright for the picture is stored as infinity: such a spot counts as nothing
	vec3 tpMirrorAt(vec2 uv, float lod, float most) {
		vec3 c = textureLod(tpMirrorMap.map, uv, lod).rgb;
		float s = c.r + c.g + c.b;
		return s >= 0.0 && s < 1.9e5 ? min(c, vec3(most)) : vec3(0.0);
	}
#endif
float tpWetHash(vec3 p) {
	p = fract(p * 0.1031);
	p += dot(p, p.zyx + 31.32);
	return fract((p.x + p.y) * p.z);
}
float tpWetNoise(vec3 p) {
	vec3 i = floor(p), f = fract(p);
	f = f * f * (3.0 - 2.0 * f);
	return mix(
		mix(mix(tpWetHash(i), tpWetHash(i + vec3(1, 0, 0)), f.x), mix(tpWetHash(i + vec3(0, 1, 0)), tpWetHash(i + vec3(1, 1, 0)), f.x), f.y),
		mix(mix(tpWetHash(i + vec3(0, 0, 1)), tpWetHash(i + vec3(1, 0, 1)), f.x), mix(tpWetHash(i + vec3(0, 1, 1)), tpWetHash(i + vec3(1, 1, 1)), f.x), f.y),
		f.z);
}
// 1 = open to the sky, 0 = something is above
float tpWetOpen(vec3 p, vec3 n) {
	if (tpWet[1].w < 0.5) return 1.0;
	// rain falls at a slant: a wall is dry under a porch, not all the way down below the eaves or a window sill
	vec2 uv = (p.xz + n.xz * 0.95 - tpWet[1].xy) * vec2(1.0, -1.0) * tpWet[1].z + 0.5; // the map's v runs along -z
	if (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) return 1.0;
	float h = (p.y - tpWet[2].x) / tpWet[2].y + 0.25 / tpWet[2].y;
	vec2 px = 1.25 / vec2(textureSize(tpWetMap.map, 0));
	// four taps, each a soft step: the edge of a roof reads as splashed, not cut
	float open = 0.0;
	open += step(texture2D(tpWetMap.map, uv + px * vec2(0.4, 1.0)).r, h);
	open += step(texture2D(tpWetMap.map, uv + px * vec2(-1.0, 0.4)).r, h);
	open += step(texture2D(tpWetMap.map, uv + px * vec2(-0.4, -1.0)).r, h);
	open += step(texture2D(tpWetMap.map, uv + px * vec2(1.0, -0.4)).r, h);
	return open * 0.25;
}
// the slope of one layer of rain rings
vec2 tpWetRings(vec2 p, float t, float seed) {
	vec2 cell = floor(p);
	float h = tpWetHash(vec3(cell, seed));
	float age = fract(t * 1.25 + h);
	float turn = floor(t * 1.25 + h);
	vec2 c = 0.3 + 0.4 * vec2(tpWetHash(vec3(cell, seed + turn)), tpWetHash(vec3(cell.yx, seed + 7.0 + turn)));
	vec2 d = fract(p) - c;
	float r = length(d);
	float x = (r - age * 0.3) * 40.0;
	return d / max(r, 1e-3) * sin(x) * exp(-x * x * 0.08) * (1.0 - age) * (1.0 - age);
}
#endif
`;

const BODY = /* glsl */ `
#ifdef TP_WET
#ifdef TP_WET_MIRROR
	vec3 mirrorP = vec3(0.0), mirrorSlope = vec3(0.0);
	float mirrorPool = 0.0, mirrorFilm = 0.0;
#endif
{
	vec3 wetP = (-vViewPosition - viewMatrix[3].xyz) * mat3(viewMatrix);
	vec3 wetN = normalize(nonPerturbedNormal * mat3(viewMatrix));
	float wetUp = wetN.y;
	// rain reaches a wall at a slant, the underside of a thing hardly at all
	float wetOpen = tpWetOpen(wetP, wetN) * smoothstep(-0.6, 0.05, wetUp);
	float wetGrain = 0.65 * tpWetNoise(wetP * 1.1) + 0.35 * tpWetNoise(wetP * 4.7);
	float wetAmount = tpWet[0].x * wetOpen;
	float wetStand = tpWet[0].y * wetOpen;
	for (int i = 0; i < 4; i++) {
		float force = tpWet[7][i];
		if (force == 0.0) continue;
		float reach = abs(force) * (1.0 - smoothstep(0.35, 1.0, distance(wetP, tpWet[3 + i].xyz) / tpWet[3 + i].w + 0.12 * (wetGrain - 0.5)));
		if (force < 0.0) {
			wetAmount *= 1.0 - reach;
			wetStand *= 1.0 - reach;
		} else {
			wetAmount = max(wetAmount, reach);
			wetStand = max(wetStand, reach * 0.6);
		}
	}
	#ifdef TP_WET_OWN
		// x = always this wet, y = rain and zones reach it
		wetAmount = max(wetAmount * woOwn.y, woOwn.x);
		wetStand *= woOwn.y;
	#endif
	// soaks and dries in patches: 0 stays 0 and 1 is wet everywhere
	float wetFilm = smoothstep(wetGrain * 0.55, wetGrain * 0.55 + 0.45, wetAmount);
	float wetPool = 0.0;
	float wetFlat = smoothstep(0.93, 0.985, wetUp);
	if (wetFlat > 0.0 && wetStand > 0.0) {
		float low = 0.7 * tpWetNoise(vec3(wetP.x * 0.45, 3.0, wetP.z * 0.45)) + 0.3 * tpWetNoise(vec3(wetP.x * 1.7, 9.0, wetP.z * 1.7));
		// joints and dirt are dark and lie low: the water's edge follows the stones
		low += 0.22 * (clamp(dot(material.diffuseColor, vec3(0.3, 0.6, 0.1)) * 3.0, 0.0, 1.0) - 0.5);
		wetPool = smoothstep(low - 0.02, low + 0.03, wetStand * 0.95) * wetFlat;
		#ifdef TP_RELIEF_ON
			// deep relief has low spots of its own, and its walk ended on the water in them
			if (tpRelDeep > 0.0) wetPool = smoothstep(-0.03, -0.005, tpRelWater - tpRelH) * step(0.001, tpRelWater) * wetFlat;
		#endif
		wetFilm = max(wetFilm, wetPool);
	}
	#ifdef TP_HAIR
		// hair takes it from here (hair/hairShader.js): no flat film on it, the strands draw together
		hrWet = wetFilm;
		hrMeasure();
		// skin has its film up to the hair and it fades out there: cut off, it was a hard dark step along a soaked hairline and a line in the parting
		float wetSkin = hrFilm();
		wetFilm *= wetSkin;
		wetPool *= wetSkin;
		if (!hrHere())
	#endif
	{
	float wetPorous = clamp((material.roughness - 0.2) * 1.5, 0.0, 1.0) * (1.0 - metalnessFactor);
	#ifdef USE_SHEEN
		wetPorous = max(wetPorous, 0.9); // cloth drinks most
		material.sheenColor *= 1.0 - 0.8 * wetFilm;
	#endif
	float wetDark = wetFilm * wetPorous;
	vec3 wetTint = pow(max(material.diffuseColor, vec3(1e-4)), vec3(1.0 + 0.5 * wetDark)) * (1.0 - 0.42 * wetDark) * (1.0 - 0.5 * wetPool);
	#ifdef TP_WET_OWN
		// skin beside a head with hair (wetSkin.js): as the head's own, below
		wetTint = mix(wetTint, material.diffuseColor * (1.0 - 0.22 * wetFilm), woOwn.z);
	#endif
	#ifdef TP_HAIR
		// a head and its neck are skin: it drinks no water like stone or cloth. A little darker, in its own hue, and glossy. Further down the same mesh may wear clothes (the Cinematic twin: hairCover.js scalpLook)
		wetTint = mix(material.diffuseColor * (1.0 - 0.22 * wetFilm), wetTint, smoothstep(1.15, 1.45, (hrSpan.x - vHrAt.y) / hrSpan.y));
	#endif
	material.diffuseContribution *= wetTint / max(material.diffuseColor, vec3(1e-4));
	material.diffuseColor = wetTint;

	vec3 wetSlope = vec3(0.0);
	#ifndef TP_WET_LOW
		float wetNear = 1.0 - smoothstep(8.0, 22.0, length(vViewPosition));
		if (wetPool > 0.01 && tpWet[0].w > 0.0 && wetNear > 0.0) {
			vec2 rings = tpWetRings(wetP.xz * 2.6, tpWet[0].z, 1.0) + tpWetRings(wetP.xz * 3.7 + 0.37, tpWet[0].z + 0.4, 5.0);
			// and the shiver the rain gives the whole surface: it is what draws a lamp out into a broken line
			vec3 shiver = vec3(wetP.x * 7.0, tpWet[0].z * 2.0, wetP.z * 7.0);
			vec2 lean = vec2(tpWetNoise(shiver), tpWetNoise(shiver + vec3(31.0, 0.0, 17.0))) - 0.5;
			wetSlope.xz = (rings * 0.35 + lean * 0.05) * wetPool * wetNear * min(1.0, tpWet[0].w * 1.5);
		}
		float wetSteep = 1.0 - smoothstep(0.25, 0.6, abs(wetUp));
		if (wetSteep * wetFilm * wetNear > 0.01) {
			vec3 side = normalize(vec3(wetN.z, 0.0, -wetN.x) + vec3(1e-4, 0.0, 0.0));
			float x = dot(wetP, side) * 14.0 + 0.6 * tpWetNoise(vec3(wetP.y * 3.0, 2.0, floor(dot(wetP, side) * 14.0)));
			float col = floor(x);
			float h = tpWetHash(vec3(col, 11.0, 3.0));
			float run = fract(wetP.y * 0.5 + tpWet[0].z * (0.1 + 0.1 * floor(h * 4.0)) + h);
			float at = fract(x) - 0.5;
			float streak = (1.0 - smoothstep(0.1, 0.32, abs(at))) * smoothstep(0.0, 0.03, run) * (1.0 - smoothstep(0.1, 0.55, run)) * step(0.3, h);
			wetSlope += side * at * 4.0 * streak * wetSteep * wetFilm * wetNear * min(1.0, tpWet[0].w + 0.25);
		}
	#endif
	#ifdef TP_WET_MIRROR
		mirrorP = wetP;
		mirrorSlope = wetSlope;
		mirrorPool = wetPool;
		mirrorFilm = wetFilm * smoothstep(0.9, 0.985, wetUp);
	#endif
	// standing water is flat; a film clings to the bumps under it and breaks a light into many
	vec3 wetTop = normalize(mix(nonPerturbedNormal, normal, 0.4 * (1.0 - wetPool)) + (viewMatrix * vec4(wetSlope, 0.0)).xyz);
	#ifdef USE_CLEARCOAT
		float wetCoat = max(wetFilm * 0.65, wetPool);
		// How far the coat has water's own shine. A dry surface has no coat, and three's empty one is mirror-sharp: mixed in by the coat's own strength,
		// the first trace of water was a needle of light brighter than the soaked surface. So it is as soft as soaked from the first drop, and only its strength grows
		float wetShine = material.clearcoat > 0.0 ? wetCoat : max(0.65, wetPool);
		material.clearcoatF0 = mix(material.clearcoatF0, vec3(0.02), wetShine * (1.0 - material.clearcoat));
		material.clearcoatRoughness = mix(material.clearcoatRoughness, mix(0.26, 0.045, max(wetPool, wetFilm * 0.5 * smoothstep(0.6, 0.95, wetUp))), wetShine);
		material.clearcoat = max(material.clearcoat, wetCoat);
		clearcoatNormal = wetTop;
		material.roughness = mix(material.roughness, material.roughness * 0.75, wetFilm);
	#else
		// the light level: one lobe, so the water replaces the base's own shine
		float wetGloss = wetFilm;
		#ifdef TP_RELIEF_ON
			// water runs off the steep sides of a stone: as a mirror there they would flash white in the sun
			if (tpRelDeep > 0.0) wetGloss *= smoothstep(0.6, 0.95, dot(normal, nonPerturbedNormal));
		#endif
		material.roughness = mix(material.roughness, 0.1 + 0.3 * material.roughness, wetGloss);
		material.roughness = mix(material.roughness, 0.06, wetPool);
		normal = normalize(mix(normal, wetTop, max(wetPool, wetFilm * 0.4)));
	#endif
	}
}
#endif
`;

// after the sky's reflection is known: where the mirror has a picture, the water shows that instead (same Fresnel)
const END = /* glsl */ `
#if defined(TP_WET_MIRROR) && defined(USE_CLEARCOAT)
	float mirrorOn = max(mirrorPool, mirrorFilm) * (1.0 - smoothstep(0.2, 0.5, abs(mirrorP.y - tpMirror[5].x)));
	if (tpMirror[4].w > 0.5 && mirrorOn > 0.01 && distance(cameraPosition, tpMirror[4].xyz) < 0.001) {
		vec4 at = mat4(tpMirror[0], tpMirror[1], tpMirror[2], tpMirror[3]) * vec4(mirrorP, 1.0);
		vec2 uv = at.xy / at.w + (viewMatrix * vec4(mirrorSlope, 0.0)).xy * 0.09;
		vec2 rim = smoothstep(vec2(0.0), vec2(0.04), uv) * smoothstep(vec2(0.0), vec2(0.04), 1.0 - uv);
		mirrorOn *= rim.x * rim.y * step(0.0, at.w);
		// the picture is half size: four soft taps, or a bright edge in the water shows its steps
		vec2 px = 0.6 / vec2(textureSize(tpMirrorMap.map, 0));
		// beaten water spreads what it shows up and down, the more the farther off
		px.y += 0.011 * min(1.0, tpWet[0].w) * smoothstep(1.0, 12.0, length(vViewPosition));
		vec3 seen = 0.25 * (tpMirrorAt(uv + px, 0.0, 6.0) + tpMirrorAt(uv - px, 0.0, 6.0) + tpMirrorAt(uv + vec2(px.x, -px.y), 0.0, 6.0) + tpMirrorAt(uv + vec2(-px.x, px.y), 0.0, 6.0));
		if (mirrorPool < 0.99) {
			// a rough wet surface seen at a low angle draws lights out towards the viewer
			vec3 smear = vec3(0.0);
			vec2 bump = (clearcoatNormal - nonPerturbedNormal).xy * 0.1;
			float sum = 0.0;
			for (int i = 0; i < 9; i++) {
				float t = (float(i) - 4.0) / 4.5;
				float w = 1.0 - t * t;
				smear += w * tpMirrorAt(uv + bump + vec2(0.0, t * 0.2), 3.0, 12.0);
				sum += w;
			}
			seen = mix(smear / sum, seen, mirrorPool);
		}
		seen *= EnvironmentBRDF(clearcoatNormal, geometryViewDir, material.clearcoatF0, material.clearcoatF90, material.clearcoatRoughness);
		clearcoatSpecularIndirect = mix(clearcoatSpecularIndirect, seen, mirrorOn);
	}
#endif
`;

let installed = false;

/** Put the block in three's chunks (once). Programs compiled before it are untouched. */
export function installWetShader() {
	if (installed) return;
	installed = true;
	const C = /** @type {any} */ (THREE.ShaderChunk);
	C.lights_physical_pars_fragment += PARS;
	C.lights_physical_fragment += BODY;
	C.lights_fragment_end += END;
	const u = /** @type {any} */ (THREE.ShaderLib).physical.uniforms;
	u.tpWet = { value: WET };
	u.tpWetMap = { value: WET_MAP };
	u.tpMirror = { value: MIRROR };
	u.tpMirrorMap = { value: MIRROR_MAP };
}

/** the defines a wet material carries @param {boolean} low @param {boolean} [mirror] */
export function wetDefines(low, mirror) {
	if (low) return { TP_WET: '', TP_WET_LOW: '' };
	return mirror ? { TP_WET: '', USE_CLEARCOAT: '', TP_WET_MIRROR: '' } : { TP_WET: '', USE_CLEARCOAT: '' };
}
