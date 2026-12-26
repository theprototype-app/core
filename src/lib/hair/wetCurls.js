// THE WET CURLS OF A PHONE: the program and the hairs of 2.8.0, which people picked over three newer ways. They hang on the guides of the hair they come for
// (hairStrands.js), which goes hair by hair once these are there. Light, bend and paint are one text, made for this alone: nothing else here changes with it.
import * as THREE from 'three';
import { HAND_BODY, HAND_VARY, handOut, MAP_READ, MAP_STRAND } from './hairMapShader.js';
import { locksOf, nearestThree, scatterRoots, smoothGuide } from './strandsCore.js';
import { SKULL } from './hairShader.js';

const VARY =
	'varying vec3 vHsT;\nvarying vec3 vHsN;\nvarying vec4 vHsK;\nvarying vec4 vHsR;\nvarying float vHsF;\nfloat hsF = 0.0;\n';
const HEAD = /* glsl */ `
#define TP_HAIR
uniform vec4 hrA;
uniform vec4 hrB;
uniform vec3 hrTint;
float hrWet = 0.0;

#define TP_HAIR_STRANDS
uniform float hsWet;
uniform float hsDamp;
varying vec3 vHsT;
varying vec3 vHsN;
varying vec4 vHsK; // along, across, depth under the coat, width in pixels
varying vec4 vHsR;
varying float vHsF; // how much of it is the skin under it: a hair finer than a pixel
uniform vec3 hsSkin;
`;
const LIGHT = /* glsl */ `
#include <lights_physical_pars_fragment>
vec3 hrT = vec3(0.0, 1.0, 0.0);
float hrShift = 0.04;
float hrWide = 0.1;
float hrGloss = 1.0;
float hrOpen = 1.0;
bool hrOn = true;
#ifdef TP_HAIR_STRANDS
	// many hairs lie every way: the coloured shine is a broad band on a head of them
	#define HR_WHITE 0.3
	#define HR_COLOURED 6.5
	#define HR_SHEEN hrLobe(hrWide * 2.0 + 0.22, s - 4.0 * hrShift) * exp(5.0 * cosPhi - 4.8)
#else
	#define HR_WHITE 0.17
	#define HR_COLOURED 4.0
	#define HR_SHEEN hrLobe(hrWide * 2.0, s - 4.0 * hrShift) * exp(17.0 * cosPhi - 16.78)
#endif
float hrHash(vec2 p) {
	vec3 q = fract(vec3(p.xyx) * 0.1031);
	q += dot(q, q.yzx + 33.33);
	return fract((q.x + q.y) * q.z);
}
// fine across (x, wraps after per cells), long along (y); -1..1
float hrNoise(float x, float per, float y) {
	float i = floor(x), j = floor(y);
	vec2 f = vec2(x - i, y - j);
	f = f * f * (3.0 - 2.0 * f);
	float i0 = mod(i, per), i1 = mod(i + 1.0, per);
	return mix(mix(hrHash(vec2(i0, j)), hrHash(vec2(i1, j)), f.x), mix(hrHash(vec2(i0, j + 1.0)), hrHash(vec2(i1, j + 1.0)), f.x), f.y) * 2.0 - 1.0;
}
float hrLobe(float width, float x) {
	return exp(-0.5 * x * x / (width * width)) / (2.5066 * width);
}
float hrFresnel(float c) {
	return 0.0465 + 0.9535 * pow(1.0 - saturate(c), 5.0);
}
// the normal a strand turns to the eye
vec3 hrFacing(vec3 V, vec3 N) {
	return normalize(mix(normalize(V - hrT * dot(V, hrT) + N * 1e-3), N, 0.4));
}
void RE_Direct_Hair(const in IncidentLight directLight, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in PhysicalMaterial material, inout ReflectedLight reflectedLight) {
	if (!hrOn) {
		RE_Direct_Physical(directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight);
		return;
	}
	vec3 L = directLight.direction, V = geometryViewDir;
	float sL = clamp(dot(hrT, L), -1.0, 1.0), sV = clamp(dot(hrT, V), -1.0, 1.0);
	float cosD = max(cos(0.5 * abs(asin(sV) - asin(sL))), 0.1);
	vec3 Lp = L - sL * hrT, Vp = V - sV * hrT;
	float cosPhi = dot(Lp, Vp) * inversesqrt(dot(Lp, Lp) * dot(Vp, Vp) + 1e-4);
	float cosHalf = sqrt(saturate(0.5 + 0.5 * cosPhi));
	float NoL = dot(geometryNormal, L), NoV = abs(dot(geometryNormal, V));
	float lit = smoothstep(-0.2, 0.4, NoL);
	vec3 colour = max(material.diffuseColor, vec3(1e-3));
	float s = sL + sV;

	float f = hrFresnel(sqrt(saturate(0.5 + 0.5 * dot(V, L))));
	vec3 own = colour / max(max(colour.r, colour.g), colour.b);
	vec3 spec = mix(vec3(1.0), own, 0.55 + 0.2 * hrWet) * hrLobe(hrWide, s + 2.0 * hrShift) * HR_WHITE * cosHalf * f * lit;

	f = hrFresnel(cosD * 0.5);
	spec += HR_SHEEN * (1.0 - f) * (1.0 - f) * f * lit * pow(colour, vec3(0.6 / cosD)) * hrTint * HR_COLOURED * (1.0 - 0.6 * hrWet); // (all of it made wet curls red)
	#ifdef TP_HAIR_STRANDS
		// water runs round each soaked lock and mirrors the light
		spec += mix(vec3(1.0), own, 0.65) * hrWet * 0.17 * lit * pow(saturate(dot(geometryNormal, normalize(L + V))), 90.0);
	#endif
	spec *= hrGloss;
	#ifdef TP_HAIR_STRANDS
		// soaked, the coat lies smooth: one broad band of shine in the hair's own colour goes round the head
		spec += mix(vec3(1.0), own, 0.8) * hrWet * 0.022 * hrLobe(0.07, s + 0.06) * cosHalf * lit * lit * (0.3 + 0.7 * hrGloss);
		// a hair is thinner than the glint on it: past this it only makes dotted lines
		spec = spec / (1.0 + 0.9 * max(max(spec.r, spec.g), spec.b) * (1.0 + 1.5 * hrWet));
	#endif

	#if defined( DOUBLE_SIDED ) && !defined( TP_HAIR_STRANDS )
		float thin = 1.0;
	#else
		float thin = (1.0 - NoV) * (1.0 - NoV) * smoothstep(-0.9, 0.0, NoL);
	#endif
	float a = 1.0 / (1.19 / cosD + 0.36 * cosD);
	float h = cosHalf * (1.0 + a * (0.6 - 0.8 * cosPhi));
	f = hrFresnel(cosD * sqrt(saturate(1.0 - h * h)));
	spec += hrLobe(hrWide * 0.5 + 0.1, s - hrShift) * exp(-3.65 * cosPhi - 3.98) * (1.0 - f) * (1.0 - f) * thin * hrB.y * pow(colour, vec3(0.5 * sqrt(max(0.0, 1.0 - h * h * a * a)) / cosD));

	// what bounces about between the strands: wrapped, and it picks up colour where it is thin
	float wrap = 0.5 * hrB.y * (1.0 - 0.6 * hrWet);
	float d = saturate((dot(mix(geometryNormal, hrFacing(V, geometryNormal), 0.3), L) + wrap) / ((1.0 + wrap) * (1.0 + wrap)));
	reflectedLight.directDiffuse += directLight.color * colour * RECIPROCAL_PI * d * hrOpen;
	reflectedLight.directSpecular += directLight.color * spec * hrOpen * (1.0 - 0.65 * hrWet); // (soaked, a third: in full its curls were bright patches on black, and the slider jumped where they come in)
}
void RE_IndirectSpecular_Hair(const in vec3 radiance, const in vec3 irradiance, const in vec3 clearcoatRadiance, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in PhysicalMaterial material, inout ReflectedLight reflectedLight) {
	if (!hrOn) {
		RE_IndirectSpecular_Physical(radiance, irradiance, clearcoatRadiance, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight);
		return;
	}
	reflectedLight.indirectDiffuse += material.diffuseColor * irradiance * RECIPROCAL_PI * hrOpen;
	// the sky on a wet coat, as on the straighter hair (hairShader.js): without it a crown was black
	vec3 hue = material.diffuseColor / max(max(max(material.diffuseColor.r, material.diffuseColor.g), material.diffuseColor.b), 1e-3);
	reflectedLight.indirectSpecular += mix(vec3(1.0), hue, 0.7 * (1.0 - hrWet * hrWet * hrWet * hrWet)) * irradiance * RECIPROCAL_PI * hrWet * min(0.3, hrFresnel(abs(dot(geometryNormal, geometryViewDir)))) * clamp(hrGloss, 0.5, 2.0) * hrOpen;
	#ifdef USE_ENVMAP
		vec3 N = hrFacing(geometryViewDir, geometryNormal);
		float rough = clamp(sqrt(hrWide), 0.15, 1.0);
		float f = hrFresnel(abs(dot(N, geometryViewDir)));
		vec3 env = getIBLRadiance(geometryViewDir, normalize(N - hrT * hrShift), rough) * f;
		#ifdef TP_HAIR_LOW
			env += radiance * material.diffuseColor * hrTint * 0.1;
		#else
			env += getIBLRadiance(geometryViewDir, normalize(N + hrT * 2.0 * hrShift), min(1.0, rough * 1.4)) * material.diffuseColor * hrTint * 0.12;
		#endif
		reflectedLight.indirectSpecular += env * min(hrGloss, 3.0) * hrOpen;
	#endif
}
#undef RE_Direct
#define RE_Direct RE_Direct_Hair
#undef RE_IndirectSpecular
#define RE_IndirectSpecular RE_IndirectSpecular_Hair
`;
const PAINT = /* glsl */ `
{
	// at the rim of a sliver the card reads past its corners, far past them: unclamped, the powers below turn that into black dots
	float along = clamp(vHsK.x, 0.0, 1.0);
	hrWet = hsWet * hrB.z;
	hrT = normalize(vHsT);
	vec3 V = normalize(vViewPosition);
	vec3 side = normalize(cross(hrT, V) + vec3(1e-6));
	// a hair under a pixel wide is an average of hairs: its own quirks fade, or they would sparkle as it moves
	float own = smoothstep(0.6, 2.5, vHsK.w);
	float vary = hrB.x * mix(0.35, 1.0, own);
	float r = vHsR.x * 2.0 - 1.0;
	vec3 out3 = normalize(vHsN);
	normal = normalize(out3 * 0.8 + V * 0.25 + side * clamp(vHsK.y, -1.0, 1.0) * 0.5 * own);
	float apart = smoothstep(0.03, 0.4, along) * (1.0 - 0.6 * hrWet); // locks tell apart further down, not where they come up
	float lockR = (vHsR.y * 2.0 - 1.0) * apart; // shared by a lock
	vec3 shade = material.diffuseColor * (1.0 + (0.5 * r + 0.6 * lockR) * vary) * mix(vec3(1.0), vec3(1.12, 0.98, 0.84), (vHsR.y - 0.35) * vary * 1.4 * apart);
	shade *= mix(0.6 + 0.25 * hrWet, 1.0, smoothstep(0.0, 0.6, along)) * mix(0.92, 1.3, along); // dark at the roots, bleached at the tips
	shade = pow(max(shade, vec3(1e-4)), vec3(1.0 + 0.15 * hrWet)) * (1.0 - 0.52 * hrWet);
	shade = mix(shade, vec3(dot(shade, vec3(0.3, 0.59, 0.11))), 0.45 * hsDamp * hrWet) * (1.0 - hsDamp * hrWet); // water takes light and colour, as from the straighter hair (hairShader.js)
	shade = mix(shade, hsSkin * (1.0 - 0.4 * hrWet), vHsF); // wet skin is darker too
	material.diffuseColor = shade;
	material.diffuseContribution = shade;
	hrShift = hrA.z + (0.11 * r + 0.05 * lockR) * vary;
	hrWide = max(hrA.y * (1.0 - 0.4 * hrWet), mix(0.16, 0.05, own));
	hrGloss = 1.5 * hrA.x * (1.0 + 0.4 * vary * (vHsR.z * 2.0 - 1.0)) * (1.0 + 0.45 * hrWet) + 0.2 * hrWet;
	hrGloss *= mix(1.0, smoothstep(0.0, 0.3, along), 0.7 * hrWet); // no glitter where soaked locks set in
	// soaked, thin glints on single hairs, not a white sheet
	hrGloss *= mix(1.0, 0.2 + 1.7 * vHsR.z * vHsR.z * vHsR.z, 0.85 * hrWet);
	// the shine breaks up lock by lock
	hrGloss *= 0.75 + 0.3 * sin(lockR * 37.0 + along * 3.0 * (1.0 - hrWet)) * (1.0 - 0.5 * hrWet);
	// how much of the light gets down to it, past the hair above
	hrOpen = mix(mix(0.13 + 0.3 * hrWet, 1.0, pow(clamp(vHsK.z, 0.0, 1.0), 1.6)), 1.0, vHsF);
	// soaked, a hair that stands for the skin under it has no shine of its own: it showed as pale streaks at the hairline
	hrGloss *= mix((1.0 - vHsF) * (1.0 - vHsF), 1.0 - smoothstep(0.0, 0.25, vHsF), hrWet);
	material.roughness = clamp(sqrt(hrWide), 0.15, 1.0);
}
#include <lights_fragment_begin>
`;
/** one hair: a ribbon turned to the eye along a blend of three guides */
const BEND = SKULL + /* glsl */ `
attribute vec3 aRoot;
attribute vec3 aOut;
attribute vec3 aLock;
attribute vec3 aGuide;
attribute vec3 aBlend;
attribute vec4 aRand;
uniform sampler2D hsTex;
uniform vec4 hsForm; // width, volume, curl radius, turns
uniform vec4 hsView; // pixels per unit at 1 m (under 0: at every distance, for a shadow), links, strands, lock pull
uniform float hsWet;
uniform float hsTall; // the head, in metres
uniform float hsHere; // how many of them have come, 0..1
vec3 hsP, hsT, hsN;
vec4 hsK;
bool hsGone;
vec2 hsB; // how much of the second and third guide
vec3 hsCell(int k, float g) {
	return texelFetch(hsTex, ivec2(k, int(g + 0.5)), 0).xyz;
}
vec3 hsPoint(int k) {
	return hsCell(k, aGuide.x) * (1.0 - hsB.x - hsB.y) + hsCell(k, aGuide.y) * hsB.x + hsCell(k, aGuide.z) * hsB.y;
}
// two guides that part (one falls left of the face, one right) share no hair: it would hang through the head
float hsTogether(float g, int last) {
	float root = length(hsCell(0, g) - hsCell(0, aGuide.x)), size = length(hsCell(1, aGuide.x) - hsCell(0, aGuide.x)) * float(last);
	return 1.0 - smoothstep(1.4, 2.4, length(hsCell(last, g) - hsCell(last, aGuide.x)) / (root + 0.06 * size));
}
void hsStrand() {
	int last = int(hsView.y + 0.5), k = int(position.y + 0.5), g0 = int(aGuide.x + 0.5);
	float t = position.y / hsView.y;
	// the short fine hairs of a hairline and a parting: stiff, their own way in aLock, no guide to follow
	bool fine = aBlend.z < -0.5;
	float edge = fine ? 0.0 : aBlend.z;
	hsB = fine ? vec2(0.0) : aBlend.xy * vec2(hsTogether(aGuide.y, last), hsTogether(aGuide.z, last));
	mat3 M = mat3(texelFetch(hsTex, ivec2(last + 1, g0), 0).xyz, texelFetch(hsTex, ivec2(last + 2, g0), 0).xyz, texelFetch(hsTex, ivec2(last + 3, g0), 0).xyz);
	vec3 start = hsPoint(0);
	vec3 off = texelFetch(hsTex, ivec2(0, g0), 0).xyz + M * aRoot - start;
	vec3 lock = M * aLock;
	vec3 up = normalize(M * aOut);
	float reach = length(hsPoint(min(1, last)) - start) * hsView.y;
	float soak = hsWet * (1.0 - smoothstep(0.85, 0.95, hsView.w)); // spikes keep their points
	// soaked, the hairs of one guide run together into a point, some guides more than others
	float own = fract(aGuide.x * 0.618 + 0.31), point = soak * mix(0.5, 1.0, own);
	hsB *= 1.0 - point * smoothstep(0.15, 0.85, t);
	vec3 line = hsPoint(min(k + 1, last)) - hsPoint(max(k - 1, 0));
	vec3 T = normalize(line + up * 1e-6);
	// hair draws together toward its tips; soaked, all of it at once
	// a few hairs go their own way; a third are the bed: wide, dark, close to the head, so nothing shows through
	bool loose = aRand.x > 0.94, bed = aRand.w < 0.3 && edge > 0.85;
	float pull = mix(hsView.w * smoothstep(0.0, 0.7, t) * (loose ? 0.15 : 1.0), (0.55 + 0.45 * t) * smoothstep(0.0, 0.3, t), soak);
	// locks lie over and under each other
	// (mostly the one that comes from further up lies on top, or a crown looks like scales)
	float high = bed ? 0.05 : loose ? 1.15 : 0.12 + 0.6 * aRand.y + 0.3 * aRand.w, lift = bed || loose ? high : 0.4 + 0.35 * high;
	float puff = hsForm.y * (1.0 - 0.93 * hsWet) * lift;
	// short soaked hair cannot reach the middle of its lock: it would lie there like a star
	pull *= mix(1.0, min(1.0, 0.3 * reach / max(length(lock), 1e-5)), soak);
	pull *= 1.0 - 0.45 * smoothstep(0.7, 1.0, t) * (1.0 - hsWet) * (1.0 - smoothstep(0.85, 0.95, hsView.w)); // dry, a lock opens again at its end
	// thick where they leave the head, one point at the end, and none of them hangs quite straight
	off *= 1.0 - (0.3 * soak * smoothstep(0.05, 0.4, t) + 0.68 * point * t * t) * min(1.0, 0.3 * reach / max(length(off), 1e-5));
	vec3 p = hsPoint(k) + off + lock * pull + up * puff * (1.0 - exp(-5.0 * t)) * (1.0 - 0.35 * t);
	if (soak > 0.0 && !fine) {
		// and neighbouring guides into one lock, thick and with one tip, that swings a little to its own side
		float lead = texelFetch(hsTex, ivec2(last + 1, g0), 0).w, turn = fract(lead * 0.618 + 0.31);
		float join = soak * hsTogether(lead, last) * smoothstep(0.35, 1.0, t) * 0.85 * edge; // late: a chord between two guides would cut through the head
		vec3 over = hsCell(k, lead) - hsCell(k, aGuide.x);
		join *= min(1.0, 0.3 * reach / max(length(over), 1e-5)); // short hair does not reach
		p += over * join + up * length(over) * 0.3 * join; // round the head, not through it
		p += normalize(cross(T, up) + vec3(1e-6)) * reach * soak * (0.11 * (turn - 0.5) * t * t + 0.02 * sin(turn * 40.0 + t * 7.0) * t);
	}
	// curls turn together within a lock, and hang out straighter when wet
	float radius = fine ? 0.0 : hsForm.z * (1.0 - 0.55 * hsWet) * (0.7 + 0.6 * aRand.y);
	if (fine) {
		vec3 way = M * aLock;
		way -= up * dot(way, up) * 0.8 * hsWet; // wet, they lie on the skin
		float size = length(way);
		vec3 bend = (normalize(hsCell(min(2, last), aGuide.x) - hsCell(0, aGuide.x) + up * 1e-6) * 0.6 - up * 0.3) * size;
		p = hsCell(0, aGuide.x) + M * aRoot + way * t + bend * t * t;
		T = normalize(way + bend * 2.0 * t + up * 1e-6);
	}
	float clearOf = 0.1 * hsTall + 2.2 * radius;
	vec4 skin = fine || hsSkullWide.w <= 0.0 ? vec4(up, 0.0) : hsOff(p, up, clearOf);
	vec3 swing = vec3(0.0);
	float grow = 0.0, open = 1.0, turns = hsForm.w * hsOwnTurns(aRand.y);
	if (radius > 0.0) {
		vec3 a = normalize(cross(T, up + vec3(1e-4, 2e-4, 0.0))), b = cross(T, a);
		float seed = aRand.y * (6.2832 - 3.8 * hsWet) + (loose ? aRand.x * 40.0 - 6.2832 * hsWet * (fract(aRand.x * 6.3662 + 0.5) - 0.5) : (aRand.x - 0.5) * (0.7 - 0.5 * hsWet)); // water draws a loose hair into step with its lock: out of step they were a net
		float late = max(0.0, 2.0 * t - 1.0), slow = 1.0 - 0.8 * hsWet * late; // wet, it turns ever slower toward the tip: an end in the middle of a bend was a hook
		float turn = 6.2832 * turns * (t - 0.2 * hsWet * late * late) + seed;
		grow = smoothstep(0.0, 0.18 + 0.2 * hsWet, t);
		open = hsOpen(skin, radius, hsTall);
		open *= 1.0 - 0.7 * hsWet * (1.0 - open); // water presses it flat on the head
		swing = hsLies(skin, (a * (cos(turn) - cos(seed)) + b * (sin(turn) - sin(seed))) * radius * grow, open, 1.0 + 0.6 * hsWet);
		// wet, a wave lingers where it turns, as a river does: flat and steep, it was straight pieces with corners
		float linger = 0.6 * hsWet * grow;
		// (the turns the eye sees, from any side: lingering at the others made these sharper)
		vec3 seen = cross(T, isOrthographic ? vec3(viewMatrix[0][2], viewMatrix[1][2], viewMatrix[2][2]) : cameraPosition - p);
		vec2 to = vec2(dot(a, seen), dot(b, seen)) / max(length(seen), 1e-6);
		float seenCos = cos(turn) * to.x + sin(turn) * to.y, seenSin = sin(turn) * to.x - cos(turn) * to.y;
		swing += T * reach * linger * 2.0 * seenCos * seenSin / (12.5664 * turns);
		T = normalize(T * reach * (1.0 + linger * (seenCos * seenCos - seenSin * seenSin)) + hsLies(skin, (b * cos(turn) - a * sin(turn)) * radius * grow * 6.2832 * turns * slow, open, 1.0 + 0.6 * hsWet));
	}
	p += swing;
	if (!fine && skin.w < clearOf) { // it slides over the head (hairShader.js)
		vec3 over = hsOver(skin, swing, radius * grow * open, high, hsTall) * smoothstep(0.0, 0.08, t);
		p += over;
		T = normalize(T - skin.xyz * min(0.0, dot(T, skin.xyz)) * smoothstep(0.0, 0.012 * hsTall, length(over)));
	}
	vec3 toEye = isOrthographic ? vec3(viewMatrix[0][2], viewMatrix[1][2], viewMatrix[2][2]) : cameraPosition - p;
	float far = isOrthographic || hsView.x < 0.0 ? 1.0 : max(length(toEye), 1e-3), scale = abs(hsView.x);
	vec3 side = normalize(cross(T, toEye) + vec3(1e-7));
	// thinner than a pixel would shimmer: from there on fewer hairs, as wide as a pixel, each leaving by narrowing
	float px = hsForm.x * scale / far;
	float keep = clamp(px / 1.1, 0.06, 1.0);
	float rank = float(gl_InstanceID) / hsView.z;
	float stay = keep >= 1.0 ? 1.0 : 1.0 - smoothstep(keep * 0.75, keep, rank);
	stay *= clamp(hsHere * 6.0 - 5.0 * fract(aRand.x * 17.3 + aRand.z * 9.1), 0.0, 1.0);
	float ends = mix(mix(0.86, 0.68, hsWet), 1.0, mix(0.75 * aRand.z + 0.25 * aRand.y, 0.2 * aRand.z + 0.8 * aRand.y, hsWet)); // a lock ends together
	if (fine) ends = 1.0;
	// (a fine hair gives up colour only over bare skin, aBlend.xy: an end that lies back over the hair is frost if it is pale)
	// never under a pixel wide: a thinner ribbon is a row of dots and steps. What it lacks in width it gives up in colour
	// where skin is under it (the hairline, a fine hair), and the number of hairs does the rest (keep)
	float pixel = far / scale;
	float width = fine ? hsForm.x * 0.5 : hsForm.x / sqrt(keep) * max(1.0, 1.1 / max(px / sqrt(keep), 1e-3)) * (bed ? 3.0 : 0.6 * mix(0.2, 1.0, edge));
	float thin = isOrthographic ? 1.0 : clamp(width / pixel, 0.0, 1.0);
	hsF = fine ? clamp(1.0 - thin * (1.0 - 0.6 * t), 0.25 + 0.6 * t, 0.95) * (1.0 - smoothstep(0.0, 0.03, aBlend.x + aBlend.y * t)) * (0.75 - 0.6 * hsWet) : (1.0 - edge) * (1.0 - smoothstep(0.02, 0.12, t)) * max(0.55, 1.0 - thin) * (1.0 - 0.4 * hsWet);
	width = (isOrthographic ? width : max(width, (fine ? 0.8 : 0.8 + 0.4 * hsWet) * pixel)) * stay; // a whole pixel made straw of blond hair from afar
	// tips narrow, but not under a pixel: there they would break into dots
	float taper = 1.0 - smoothstep(ends * mix(0.86, 0.7, hsWet), ends, t) * 0.9;
	width *= max(taper, min(1.0, (0.9 + (fine ? 0.0 : 0.2 * hsWet)) * far / max(width * scale, 1e-6))) * (t > ends + 1e-3 ? 0.0 : 1.0);
	hsGone = stay <= 0.0;
	hsP = p + side * position.x * width;
	// where it comes up it leans out of the head: lit like that, every root glints by itself
	hsT = normalize(T - up * dot(T, up) * (1.0 - smoothstep(0.1, 0.5, t)) * (1.0 - smoothstep(0.6, 0.9, dot(T, up))));
	// round the head, and soaked, round its own lock
	if (fine) lock = vec3(0.0);
	hsN = normalize(up * 1.15 - T * dot(up, T) * 0.6 - normalize(lock + up * 1e-5) * 0.7 * hsWet * smoothstep(0.1, 0.5, t) * min(1.0, 0.3 * reach / max(length(lock), 1e-5)));
	// new hair at a crown comes up among the old: it is told apart only further down
	float under = fine ? 0.75 - 0.45 * hsWet : mix(mix(0.75, 0.34 + 0.36 * aRand.w, edge), bed ? 0.3 : clamp(high * 0.85 + 0.2 * t, 0.0, 1.0), smoothstep(0.05, 0.45, t));
	hsK = vec4(t, position.x * 2.0, under, px / sqrt(keep));
}
`;

/** @param {string} source a physical vertex shader */
export const wetCurlsVertex = (source) =>
	source
		.replace('#include <common>', () => '#include <common>\n' + VARY + HAND_VARY + BEND + MAP_READ + MAP_STRAND)
		.replace('#include <begin_vertex>', 'vec3 transformed = hsP;')
		.replace(
			'#include <beginnormal_vertex>',
			'hsStrand();\nif (hsGone) {\n\tgl_Position = vec4(2.0, 2.0, 2.0, 1.0);\n\treturn;\n}\nvec3 objectNormal = hsN;'
		)
		.replace(
			'#include <project_vertex>',
			'#include <project_vertex>\nvHsT = (viewMatrix * vec4(hsT, 0.0)).xyz;\nvHsN = (viewMatrix * vec4(hsN, 0.0)).xyz;\nvHsK = hsK;\nvHsR = aRand;\nvHsF = hsF;' + handOut('hsHand(hsK.x, 0.0, false)')
		)
		.replace(
			'#include <worldpos_vertex>',
			'#include <worldpos_vertex>\n#if defined( USE_SHADOWMAP ) || NUM_SPOT_LIGHT_COORDS > 0\n\tworldPosition.xyz += normalize(hsN) * (hsForm.y + hsForm.x * 20.0) * (1.0 + hsWet);\n#endif'
		);
/** @param {string} source a physical fragment shader */
export const wetCurlsFragment = (source) =>
	HEAD +
	HAND_VARY +
	source
		.replace('#include <lights_physical_pars_fragment>', () => LIGHT)
		.replace('#include <lights_fragment_begin>', () => HAND_BODY + PAINT);

/** links of a hair, at even steps */
const R = 45; // points a hair at least. With 34 a curl was straight pieces with corners
const MOST = 67; // and at most: about nine to a turn, long hair has many
const FAR = 34; // but on a small head nobody sees them

/** @param {{ surface: import('./strandsCore.js').Surface, wanted: number, grows: (x: number, y: number, z: number) => boolean, inside: (x: number, y: number, z: number) => number, aside: (list: ArrayLike<number>, many: number) => Float32Array,
 * guideAt: Float32Array, guideApart: Float32Array, fine: Record<string, Float32Array>, fineCount: number, own: Record<string, { value: any }>, material: any, leads: ArrayLike<number> }} from `fine` = the short hairs of a hairline, as the other hair has them */
export function growWetCurls({
	surface,
	wanted,
	grows,
	inside,
	aside,
	guideAt,
	guideApart,
	fine,
	fineCount,
	own,
	material: like,
	leads
}) {
	const guides = guideAt.length / 3;
	const roots = scatterRoots(surface, wanted, 7, grows);
	const n = roots.count;
	const N = n + fineCount;
	const apart = aside(roots.at, n);
	const lockOf = locksOf(apart, Math.min(Math.max(8, Math.round(n / 150)), n));
	/** @type {Record<string, [Float32Array, number]>} */
	const all = {
		aRoot: [new Float32Array(N * 3), 3],
		aOut: [new Float32Array(N * 3), 3],
		aLock: [new Float32Array(N * 3), 3],
		aGuide: [new Float32Array(N * 3), 3],
		aBlend: [new Float32Array(N * 3), 3],
		aRand: [new Float32Array(N * 4), 4],
		uv: [new Float32Array(N * 2), 2]
	};
	const near = [0, 0, 0, 0, 0, 0];
	for (let i = 0; i < n; i++) {
		const o = i * 3,
			[x, y, z] = [roots.at[o], roots.at[o + 1], roots.at[o + 2]];
		const lock = lockOf(apart[o], apart[o + 1], apart[o + 2]);
		// a lock moves as one: all of it follows the guides of its middle
		nearestThree(
			guideApart,
			guides,
			apart[lock * 3],
			apart[lock * 3 + 1],
			apart[lock * 3 + 2],
			near
		);
		all.aGuide[0].set([near[0], near[1], near[2]], o);
		all.aBlend[0].set([near[4], near[5], Math.min(1, Math.max(0, inside(x, y, z) / 0.1))], o);
		all.aRoot[0].set(
			[x - guideAt[near[0] * 3], y - guideAt[near[0] * 3 + 1], z - guideAt[near[0] * 3 + 2]],
			o
		);
		all.aLock[0].set(
			[roots.at[lock * 3] - x, roots.at[lock * 3 + 1] - y, roots.at[lock * 3 + 2] - z],
			o
		);
		all.aRand[0].set(
			[
				(0.5 + i * 0.8191725134) % 1,
				(0.5 + lock * 0.6180339887) % 1,
				(0.5 + i * 0.5497004779) % 1,
				(0.5 + i * 0.4503) % 1
			],
			i * 4
		);
	}
	all.aOut[0].set(roots.normal.subarray(0, n * 3));
	all.uv[0].set(roots.uv.subarray(0, n * 2));
	for (const [name, [to, items]] of Object.entries(all)) {
		const has = fine[name].length / fineCount || items;
		for (let i = 0; i < fineCount; i++)
			for (let k = 0; k < items; k++) to[(n + i) * items + k] = fine[name][i * has + k];
	}
	const geometry = new THREE.InstancedBufferGeometry();
	const ribbon = [],
		index = [];
	for (let k = 0; k < MOST; k++) {
		ribbon.push(-0.5, k, 0, 0.5, k, 0);
		if (k) index.push(k * 2 - 2, k * 2 - 1, k * 2, k * 2, k * 2 - 1, k * 2 + 1);
	}
	geometry.setIndex(index);
	geometry.setAttribute('position', new THREE.Float32BufferAttribute(ribbon, 3));
	for (const [name, [array, items]] of Object.entries(all))
		geometry.setAttribute(name, new THREE.InstancedBufferAttribute(array, items));
	geometry.instanceCount = 0;
	geometry.setDrawRange(0, (R - 1) * 6);
	const W = MOST + 3;
	const rows = new Float32Array(W * guides * 4);

	let many = R;
	/** @type {[ArrayLike<number>, Float32Array, number] | null} */
	let hung = null;
	const texture = new THREE.DataTexture(rows, W, guides, THREE.RGBAFormat, THREE.FloatType);
	const u = {
		hrA: own.hrA,
		hrB: own.hrB,
		hrTint: own.hrTint,
		hsSkin: own.hsSkin,
		hsWet: own.hsWet,
		hsDamp: own.hsDamp,
		hsMap: own.hsMap,
		hsMapAt: own.hsMapAt,
		hsMapOf: own.hsMapOf,
		hsTex: { value: texture },
		hsTall: own.hsTall,
		hsSkull: own.hsSkull,
		hsSkullAt: own.hsSkullAt,
		hsSkullTurn: own.hsSkullTurn,
		hsUneven: own.hsUneven,
		hsCurls: own.hsCurls,
		hsSkullWide: own.hsSkullWide,
		hsForm: { value: new THREE.Vector4() },
		hsView: { value: new THREE.Vector4(1000, R - 1, N, 0.45) },
		hsHere: { value: 0 }
	};
	const material = new THREE.MeshStandardMaterial({ side: THREE.DoubleSide, roughness: 0.5 });
	material.userData.neverWet = true; // it is told how wet it is
	material.onBeforeCompile = (/** @type {any} */ s) => {
		Object.assign(s.uniforms, u);
		s.vertexShader = wetCurlsVertex(s.vertexShader);
		s.fragmentShader = wetCurlsFragment(s.fragmentShader);
	};
	material.defines = { ...material.defines, ...like.defines }; // has it colours by hand?
	material.customProgramCacheKey = () => 'hairwetcurls';
	const mesh = new THREE.Mesh(geometry, material);
	mesh.name = 'hair-strands-wet';
	mesh.userData.local = true;
	mesh.matrixAutoUpdate = false;
	mesh.frustumCulled = false;
	mesh.raycast = () => {};
	mesh.receiveShadow = true;
	mesh.renderOrder = 0.001; // after the hair it hangs on, which moves the guides
	const paint = () => {
		material.color.copy(like.color);
		material.envMapIntensity = like.envMapIntensity;
		if (material.map === like.map) return;
		material.map = like.map;
		material.needsUpdate = true;
	};
	paint();
	return {
		mesh,
		n,
		u,
		paint,
		/** @param {ArrayLike<number>} points the guides' @param {Float32Array} to where each guide's root stands */
		hang(points, to, each = points.length / guides) {
			hung = [points, to, each];
			for (let i = 0; i < guides; i++) {
				const o = i * W * 4;
				smoothGuide(points, i * each, rows, o, many);
				rows[o + many * 4 + 3] = leads[i];
				for (let c = 0; c < 3; c++)
					for (let k = 0; k < 3; k++) rows[o + (many + c) * 4 + k] = to[i * 16 + c * 4 + k];
			}
			texture.needsUpdate = true;
		},
		/** @param {number} share of them, 0 = none in this picture @param {number} [high] how many pixels high the head is */
		send(share, high = 1e6) {
			// between the two it stays as it is, or a head at that distance would go to and fro
			const near = Math.min(MOST, Math.max(R, Math.ceil(8.8 * u.hsForm.value.w)));
			const now = high < 260 ? FAR : high > 320 || many > FAR ? near : many;
			if (share > 0 && now !== many && hung) {
				many = now;
				u.hsView.value.y = many - 1;
				geometry.setDrawRange(0, (many - 1) * 6);
				this.hang(...hung);
			}
			geometry.instanceCount = Math.ceil(N * share);
		},
		dispose() {
			mesh.removeFromParent();
			geometry.dispose();
			material.map = null;
			material.dispose();
			texture.dispose();
		}
	};
}
