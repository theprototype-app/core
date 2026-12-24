// HAIR IN THREE'S OWN PHYSICAL SHADER, on one mesh's own clone (vertexDeform.js; hairRuntime.js puts it there): no global chunk
// changes, so nothing else compiles differently.
//
// The light model is Marschner's three paths in the cheap form Karis gave for real time (Physically Based Hair Shading in
// Unreal, SIGGRAPH 2016): R = the white highlight off the surface, shifted toward the tips; TRT = the coloured one
// that went in and out again, wider and shifted toward the roots; TT = light through the strand, the glow of hair against
// the sun. It is written for single strands; on a solid mesh the first two are held to the lit side and TT to the rim.
//
// The strands are drawn, not modelled: a noise that is fine across the hair and long along it moves the highlights, the
// colour and the normal. Each octave fades out before it gets smaller than a pixel, so distant hair is smooth and still.
// Growing "down", the across coordinate is the angle round the head, so strands meet at the crown as real ones do.
//
// Wet: weather/wetShader.js hands over how wet this point is (hrWet). Water fills the gaps: the strands draw into locks with
// dark gaps between them, tighter toward the tips, the colour deepens and both highlights narrow.

export const HAIR_DECL = /* glsl */ `
uniform vec3 hrDown;
uniform vec3 hrSide;
uniform vec3 hrMid;
varying vec3 vHrFlow;
varying vec3 vHrAt;
varying vec2 vHrUv;
`;

export const HAIR_VERTEX = /* glsl */ `
#include <begin_vertex>
{
	vec3 p = position - hrMid;
	vec3 out3 = p - hrDown * dot(p, hrDown);
	vHrAt = vec3(dot(p, hrSide), -dot(p, hrDown), dot(p, cross(hrDown, hrSide)));
	vHrUv = uv;
	// down, and at the crown away from the middle
	vec3 flow = hrDown + 0.35 * out3 / max(length(out3), 1e-4);
	#ifdef USE_SKINNING
		flow = (bindMatrixInverse * (skinMatrix * (bindMatrix * vec4(flow, 0.0)))).xyz;
	#endif
	#ifdef USE_BATCHING
		flow = mat3(batchingMatrix) * flow;
	#endif
	#ifdef USE_INSTANCING
		flow = mat3(instanceMatrix) * flow;
	#endif
	vHrFlow = (modelViewMatrix * vec4(flow, 0.0)).xyz;
}
`;

const HEAD = /* glsl */ `
#define TP_HAIR
uniform vec4 hrA;
uniform vec4 hrB;
uniform vec3 hrTint;
float hrWet = 0.0;
`;
const HEAD_LOOK = /* glsl */ `
uniform vec2 hrSpan;
uniform vec4 hrCap; // with strands on it only the scalp is hair: how far down, is the face free, half the depth, on (under 0.5: skin all over in the shade of fur, twice this deep)
uniform vec4 hrOwn; // the hair's own colour, on
uniform float hrBare; // no strands grew here (too many heads, a headset): nothing shades the scalp
varying vec3 vHrFlow;
varying vec3 vHrAt;
varying vec2 vHrUv;
// how far inside the scalp's edge, in head heights
float hrRoom() {
	if (hrCap.w < 0.5) return 1.0;
	float front = min(1.0, max(0.0, vHrAt.z / hrCap.z * 1.4));
	// it ends hair by hair and fades: no ruler line across a forehead
	float round = atan(vHrAt.x, vHrAt.z);
	float edge = 0.015 * sin(round * 9.0) + 0.008 * sin(round * 23.0 + 1.0) - 0.006 * fract(sin(floor(round * 260.0) * 12.9898) * 43758.5453);
	float room = hrCap.x * (1.0 - 0.6 * front * hrCap.y) + edge - (hrSpan.x - vHrAt.y) / hrSpan.y;
	// and a parting is a thin line of skin
	return hrCap.w > 1.5 ? min(room, abs(vHrAt.x / hrSpan.y + 0.004 * sin(vHrAt.z / hrSpan.y * 31.0)) * 11.0 + 1.1 - clamp(0.75 + 1.5 * vHrAt.z / hrCap.z, 0.0, 1.0)) : room;
}
bool hrHere() {
	return hrRoom() > 0.11;
}
`;

const PARS = /* glsl */ `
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
	spec += HR_SHEEN * (1.0 - f) * (1.0 - f) * f * lit * pow(colour, vec3(0.6 / cosD)) * hrTint * HR_COLOURED;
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
	reflectedLight.directSpecular += directLight.color * spec * hrOpen;
}
void RE_IndirectSpecular_Hair(const in vec3 radiance, const in vec3 irradiance, const in vec3 clearcoatRadiance, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in PhysicalMaterial material, inout ReflectedLight reflectedLight) {
	if (!hrOn) {
		RE_IndirectSpecular_Physical(radiance, irradiance, clearcoatRadiance, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight);
		return;
	}
	reflectedLight.indirectDiffuse += material.diffuseColor * irradiance * RECIPROCAL_PI * hrOpen;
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

const BODY = /* glsl */ `
hrOn = hrHere();
if (!hrOn) {
	// skin showing through hair that thins out
	float under = smoothstep(-0.05, 0.11, hrRoom());
	under *= under;
	material.diffuseColor = mix(material.diffuseColor, hrOwn.w > 0.5 ? hrOwn.rgb * 0.45 : material.diffuseColor * 0.45, 0.92 * under);
	// and in its shade: a wet parting glittered like a row of beads
	material.specularColor *= 1.0 - under;
	material.specularColorBlended *= 1.0 - under;
	material.specularF90 *= 1.0 - under;
	material.diffuseColor *= 1.0 - 0.5 * under;
	material.diffuseContribution = material.diffuseColor;
	#ifdef USE_CLEARCOAT
		material.clearcoat *= 1.0 - under;
	#endif
	material.diffuseContribution = material.diffuseColor;
}
if (hrOn) {
	if (hrOwn.w > 0.5) material.diffuseColor = hrOwn.rgb;
	float across, wide, tip;
	vec3 flow = vHrFlow;
	if (hrB.w < 0.5) {
		// the angle round the head; its slope from x and z, which have no seam
		float rr = max(dot(vHrAt.xz, vHrAt.xz), 1e-8);
		across = atan(vHrAt.z, vHrAt.x) * RECIPROCAL_PI2 + 0.5;
		vec2 dA = vec2(vHrAt.x * dFdx(vHrAt.z) - vHrAt.z * dFdx(vHrAt.x), vHrAt.x * dFdy(vHrAt.z) - vHrAt.z * dFdy(vHrAt.x)) / rr;
		wide = (abs(dA.x) + abs(dA.y)) * RECIPROCAL_PI2;
		tip = saturate((hrSpan.x - vHrAt.y) / hrSpan.y);
	} else {
		vec2 st = hrB.w < 1.5 ? vHrUv.yx : vHrUv; // x across, y along
		across = st.x;
		wide = fwidth(st.x);
		tip = saturate(st.y);
		// which way the along coordinate runs on the surface
		vec3 dx = dFdx(vViewPosition), dy = dFdy(vViewPosition);
		vec3 g = dFdx(st.y) * cross(dy, normal) + dFdy(st.y) * cross(normal, dx);
		flow = -g * sign(dot(cross(dx, dy), normal) + 1e-20);
	}
	vec3 T = flow - normal * dot(flow, normal);
	hrT = dot(T, T) > 1e-12 ? normalize(T) : normalize(cross(normal, vec3(0.31, 0.95, 0.05)));
	vec3 side = cross(normal, hrT);

	float n = hrA.w;
	float locks = max(4.0, floor(n / 12.0 + 0.5));
	// octaves fade out before they alias
	vec3 keep = 1.0 - smoothstep(vec3(0.3), vec3(0.9), vec3(wide * locks, wide * n, wide * n * 3.0));
	float big = hrNoise(across * locks, locks, tip * 2.0) * keep.x;
	float mid = hrNoise(across * n + big, n, tip * 5.0 + 17.0) * keep.y;
	#ifdef TP_HAIR_LOW
		float fine = 0.0;
	#else
		float fine = hrNoise(across * n * 3.0 + mid, n * 3.0, tip * 9.0 + 41.0) * keep.z;
	#endif
	float strand = 0.3 * big + 0.45 * mid + 0.25 * fine;
	float vary = hrB.x;

	// wet: rounded locks with dark gaps, tighter toward the tips
	float wet = hrWet * hrB.z;
	hrWet = wet;
	float cells = floor(locks * 1.5);
	float cell = across * cells + 0.35 * hrNoise(across * locks, locks, tip * 3.0 + 5.0);
	float at = fract(cell) - 0.5;
	float seen = 1.0 - smoothstep(0.3, 0.9, wide * cells);
	float draw = wet * seen * mix(0.35, 1.0, tip);
	// 0.499: on dry hair draw is 0, and two equal edges divide by zero
	float gap = smoothstep(0.499 - 0.3 * draw, 0.5, abs(at)) * draw;

	vec3 shade = material.diffuseColor * (1.0 + 0.7 * vary * strand);
	shade = pow(max(shade, vec3(1e-4)), vec3(1.0 + 0.15 * wet)) * (1.0 - 0.4 * wet);
	material.diffuseColor = shade;
	material.diffuseContribution = shade;
	normal = normalize(normal + side * (0.35 * vary * (0.6 * mid + 0.4 * fine) * (1.0 - 0.7 * wet) + 1.3 * at * draw));
	hrT = normalize(hrT - normal * dot(hrT, normal));
	hrShift = hrA.z + 0.09 * vary * strand * (1.0 - 0.5 * wet);
	hrWide = hrA.y * (1.0 - 0.45 * wet);
	hrGloss = hrA.x * (1.0 + 0.5 * vary * strand) * (1.0 + 0.8 * wet) + 0.15 * wet;
	bool scalp = hrCap.w > 0.5 && hrBare < 0.5; // it lies in the shade of its hair
	float skin = hrCap.w > 0.5 ? 0.0 : hrCap.w; // and the skin under fur in that of the fur
	hrOpen = (1.0 - 0.75 * gap) * (scalp ? 0.33 * (1.0 - 0.6 * wet) : 1.0 - 1.4 * skin);
	hrGloss *= scalp ? 0.1 : 1.0 - 1.8 * skin;
	material.roughness = clamp(sqrt(hrWide), 0.15, 1.0);
	#ifdef USE_CLEARCOAT
		material.clearcoat = 0.0;
	#endif
	// cards and cut-out hair open up between the locks
	#if defined( USE_ALPHATEST ) || defined( USE_ALPHAHASH )
		if (gap * tip > 0.55) discard;
	#elif !defined( OPAQUE )
		diffuseColor.a *= 1.0 - gap * tip;
	#endif
}
#include <lights_fragment_begin>
`;

/** @param {string} source a physical fragment shader, its includes not resolved yet @param {boolean} low */
export function hairFragment(source, low) {
	return (low ? '#define TP_HAIR_LOW\n' : '') + HEAD + HEAD_LOOK + source.replace('#include <lights_physical_pars_fragment>', () => PARS).replace('#include <lights_fragment_begin>', () => BODY);
}

// ---- real strands (hairStrands.js): the same light, each hair with its own direction --------------------------

const STRAND_HEAD = /* glsl */ `
#define TP_HAIR_STRANDS
uniform float hsWet;
varying vec3 vHsT;
varying vec3 vHsN;
varying vec4 vHsK; // along, across, depth under the coat, width in pixels
varying vec4 vHsR;
varying float vHsF; // how much of it is the skin under it: a hair finer than a pixel
uniform vec3 hsSkin;
`;

const STRAND_BODY = /* glsl */ `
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
	shade *= mix(0.6, 1.0, smoothstep(0.0, 0.6, along)) * mix(0.92, 1.3, along); // dark at the roots, bleached at the tips
	shade = pow(max(shade, vec3(1e-4)), vec3(1.0 + 0.15 * hrWet)) * (1.0 - 0.52 * hrWet);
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
	hrOpen = mix(mix(0.13, 1.0, pow(clamp(vHsK.z, 0.0, 1.0), 1.6)), 1.0, vHsF);
	// soaked, a hair that stands for the skin under it has no shine of its own: it showed as pale streaks at the hairline
	hrGloss *= mix((1.0 - vHsF) * (1.0 - vHsF), 1.0 - smoothstep(0.0, 0.25, vHsF), hrWet);
	material.roughness = clamp(sqrt(hrWide), 0.15, 1.0);
}
#include <lights_fragment_begin>
`;

/** @param {string} source */
export function strandFragment(source) {
	return HEAD + STRAND_HEAD + source.replace('#include <lights_physical_pars_fragment>', () => PARS).replace('#include <lights_fragment_begin>', () => STRAND_BODY);
}

/** One hair: a ribbon turned to the eye along a blend of three guides. `hsTex` holds one guide a row: its points in the
 * world, then the three columns that turn mesh space to world there. */
const STRAND_VERTEX = /* glsl */ `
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
	if (radius > 0.0) {
		vec3 a = normalize(cross(T, up + vec3(1e-4, 2e-4, 0.0))), b = cross(T, a);
		float seed = aRand.y * 6.2832 + (loose ? aRand.x * 40.0 : (aRand.x - 0.5) * 0.7);
		float turn = 6.2832 * hsForm.w * t + seed, grow = smoothstep(0.0, 0.18, t);
		p += (a * (cos(turn) - cos(seed)) + b * (sin(turn) - sin(seed))) * radius * grow;
		T = normalize(T * reach + (b * cos(turn) - a * sin(turn)) * radius * grow * 6.2832 * hsForm.w);
	}
	vec3 toEye = isOrthographic ? vec3(viewMatrix[0][2], viewMatrix[1][2], viewMatrix[2][2]) : cameraPosition - p;
	float far = isOrthographic || hsView.x < 0.0 ? 1.0 : max(length(toEye), 1e-3), scale = abs(hsView.x);
	vec3 side = normalize(cross(T, toEye) + vec3(1e-7));
	// thinner than a pixel would shimmer: from there on fewer hairs, as wide as a pixel, each leaving by narrowing
	float px = hsForm.x * scale / far;
	float keep = clamp(px / 1.1, 0.06, 1.0);
	float rank = float(gl_InstanceID) / hsView.z;
	float stay = keep >= 1.0 ? 1.0 : 1.0 - smoothstep(keep * 0.75, keep, rank);
	float ends = mix(mix(0.86, 0.68, hsWet), 1.0, mix(0.75 * aRand.z + 0.25 * aRand.y, 0.2 * aRand.z + 0.8 * aRand.y, hsWet)); // a lock ends together
	if (fine) ends = 1.0;
	// (a fine hair gives up colour only over bare skin, aBlend.xy: an end that lies back over the hair is frost if it is pale)
	// never under a pixel wide: a thinner ribbon is a row of dots and steps. What it lacks in width it gives up in colour
	// where skin is under it (the hairline, a fine hair), and the number of hairs does the rest (keep)
	float pixel = far / scale;
	float width = fine ? hsForm.x * 0.5 : hsForm.x / sqrt(keep) * max(1.0, 1.1 / max(px / sqrt(keep), 1e-3)) * (bed ? 3.0 : 0.6 * mix(0.2, 1.0, edge));
	float thin = isOrthographic ? 1.0 : clamp(width / pixel, 0.0, 1.0);
	hsF = fine ? clamp(1.0 - thin * (1.0 - 0.6 * t), 0.25 + 0.6 * t, 0.95) * (1.0 - smoothstep(0.0, 0.03, aBlend.x + aBlend.y * t)) * (0.75 - 0.6 * hsWet) : (1.0 - edge) * (1.0 - smoothstep(0.02, 0.12, t)) * max(0.55, 1.0 - thin) * (1.0 - 0.4 * hsWet);
	width = (isOrthographic ? width : max(width, 0.8 * pixel)) * stay; // a whole pixel made straw of blond hair from afar
	// tips narrow, but not under a pixel: there they would break into dots
	float taper = 1.0 - smoothstep(ends * mix(0.86, 0.7, hsWet), ends, t) * 0.9;
	width *= max(taper, min(1.0, 0.9 * far / max(width * scale, 1e-6))) * (t > ends + 1e-3 ? 0.0 : 1.0);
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

/** @param {string} source a physical (or depth) vertex shader @param {boolean} lit
 * @param {string} [body] how one hair bends (its own attributes and hsStrand()); fur has another one (fur/furShader.js) */
export function strandVertex(source, lit, body = STRAND_VERTEX) {
	// hsF (how much of a hair is the skin under it) stays 0 for a body that does not set it (fur)
	const vary = (lit ? 'varying vec3 vHsT;\nvarying vec3 vHsN;\nvarying vec4 vHsK;\nvarying vec4 vHsR;\nvarying float vHsF;\n' : '') + 'float hsF = 0.0;\n';
	let s = source.replace('#include <common>', () => '#include <common>\n' + vary + body).replace('#include <begin_vertex>', 'vec3 transformed = hsP;');
	if (lit)
		s = s
			.replace('#include <beginnormal_vertex>', 'hsStrand();\nvec3 objectNormal = hsN;')
			.replace('#include <project_vertex>', '#include <project_vertex>\nif (hsGone) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);\nvHsT = (viewMatrix * vec4(hsT, 0.0)).xyz;\nvHsN = (viewMatrix * vec4(hsN, 0.0)).xyz;\nvHsK = hsK;\nvHsR = aRand;\nvHsF = hsF;')
			// a shadow is looked up a little off the head: hair would speckle itself, its own depth is hsK.z
			.replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\n#if defined( USE_SHADOWMAP ) || NUM_SPOT_LIGHT_COORDS > 0\n\tworldPosition.xyz += normalize(hsN) * (hsForm.y + hsForm.x * 20.0);' + (body === STRAND_VERTEX ? ' // soaked, locks lie on each other: twice that\n\tworldPosition.xyz += normalize(hsN) * (hsForm.y + hsForm.x * 20.0) * hsWet;' : '') + '\n#endif');
	else s = s.replace('void main() {', 'void main() {\n\thsStrand();').replace('#include <project_vertex>', '#include <project_vertex>\nif (hsGone) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);');
	return s;
}
