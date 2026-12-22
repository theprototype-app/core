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
float hrFine = 1.0; // less for a hair under a pixel wide: its glint would be a row of dots
`;
const HEAD_LOOK = /* glsl */ `
uniform vec2 hrSpan;
uniform vec4 hrCap; // with strands on it only the scalp is hair: how far down, is the face free, half the depth, on
uniform vec4 hrOwn; // the hair's own colour, on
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
	return hrCap.w > 1.5 ? min(room, abs(vHrAt.x / hrSpan.y + 0.006 * sin(vHrAt.z / hrSpan.y * 31.0) + 0.005 * sin(vHrAt.z / hrSpan.y * 73.0)) * 8.0 + 1.2 - clamp(0.75 + 1.5 * vHrAt.z / hrCap.z, 0.0, 1.0)) : room;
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
	spec += HR_SHEEN * (1.0 - f) * (1.0 - f) * f * lit * pow(colour, vec3(0.6 / cosD)) * hrTint * HR_COLOURED * (1.0 - 0.9 * hrWet); // water closes the scales it comes from
	#ifdef TP_HAIR_STRANDS
		// water runs round each soaked lock and mirrors the light
		spec += mix(vec3(1.0), own, 0.3) * hrWet * 0.42 * hrFine * lit * pow(saturate(dot(geometryNormal, normalize(L + V))), 70.0);
	#endif
	spec *= hrGloss;
	#ifdef TP_HAIR_STRANDS
		// a hair is thinner than the glint on it: past this it only makes dotted lines
		spec = spec / (1.0 + 0.9 * max(max(spec.r, spec.g), spec.b) * (1.0 + 0.7 * hrWet));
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
		#ifdef TP_HAIR_STRANDS
			env *= mix(vec3(1.0), material.diffuseColor / max(max(material.diffuseColor.r, material.diffuseColor.g), max(material.diffuseColor.b, 1e-3)), 0.6) * 0.5; // the sky is no white patch on a crown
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
	material.diffuseColor = mix(material.diffuseColor, material.diffuseColor * (hrOwn.w > 0.5 ? vec3(0.12 + 0.75 * dot(hrOwn.rgb, vec3(0.2126, 0.7152, 0.0722))) : vec3(0.45)), (hrCap.w > 1.5 ? 0.75 : 0.95) * smoothstep(-0.05, 0.08, hrRoom()));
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
	float gap = smoothstep(0.5 - 0.3 * draw, 0.5, abs(at)) * draw;

	vec3 shade = material.diffuseColor * (1.0 + 0.7 * vary * strand);
	shade = pow(max(shade, vec3(1e-4)), vec3(1.0 + 0.15 * wet)) * (1.0 - 0.4 * wet);
	material.diffuseColor = shade;
	material.diffuseContribution = shade;
	normal = normalize(normal + side * (0.35 * vary * (0.6 * mid + 0.4 * fine) * (1.0 - 0.7 * wet) + 1.3 * at * draw));
	hrT = normalize(hrT - normal * dot(hrT, normal));
	hrShift = hrA.z + 0.09 * vary * strand * (1.0 - 0.5 * wet);
	hrWide = hrA.y * (1.0 - 0.45 * wet);
	hrGloss = hrA.x * (1.0 + 0.5 * vary * strand) * (1.0 + 0.8 * wet) + 0.15 * wet;
	hrOpen = (1.0 - 0.75 * gap) * (hrCap.w > 0.5 ? 0.2 * (1.0 - 0.6 * wet) : 1.0); // a scalp lies in the shade of its hair
	if (hrCap.w > 0.5) hrGloss *= 0.1;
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
varying vec2 vHsA; // how solid the hair is here, its tuft's number
varying vec3 vHsT;
varying vec3 vHsN;
varying vec4 vHsK; // along, across, depth under the coat, width in pixels
varying vec4 vHsR;
`;

const STRAND_BODY = /* glsl */ `
{
	float along = vHsK.x;
	hrWet = hsWet * hrB.z;
	hrT = normalize(vHsT);
	vec3 V = normalize(vViewPosition);
	vec3 side = normalize(cross(hrT, V));
	// a hair under a pixel wide is an average of hairs: its own quirks fade, or they would sparkle as it moves
	float own = smoothstep(0.6, 2.5, vHsK.w);
	hrFine = mix(0.35, 1.0, own);
	float vary = hrB.x * mix(0.35, 1.0, own);
	float r = vHsR.x * 2.0 - 1.0;
	vec3 out3 = normalize(vHsN);
	normal = normalize(out3 * 0.8 + V * 0.25 + side * vHsK.y * 0.5 * own);
	float apart = smoothstep(0.03, 0.4, along) * (1.0 - 0.25 * hrWet); // locks tell apart further down, not where they come up
	float lockR = (mix(vHsR.y, vHsA.y, 0.45) * 2.0 - 1.0) * apart; // shared by a lock
	vec3 shade = material.diffuseColor * (1.0 + (0.5 * r * (1.0 + 0.7 * hrWet) + 0.6 * lockR) * vary) * mix(vec3(1.0), vec3(1.12, 0.98, 0.84), (vHsR.y - 0.35) * vary * 1.4 * apart);
	shade *= mix(0.62, 1.0, smoothstep(0.0, 0.5, along)) * mix(0.95, 1.45, along);
	// light that gets down between the hairs went through many: darker, and more of the hair's own colour
	shade *= pow(shade / max(max(shade.r, shade.g), max(shade.b, 1e-4)) + 1e-3, vec3(0.4 * (1.0 - vHsK.z)));
	shade = pow(max(shade, vec3(1e-4)), vec3(1.0 + 0.15 * hrWet)) * (1.0 - 0.45 * hrWet);
	material.diffuseColor = shade;
	material.diffuseContribution = shade;
	hrShift = hrA.z + (0.05 * r + 0.05 * lockR) * vary;
	hrWide = max(hrA.y * (1.0 - 0.4 * hrWet), mix(0.16, 0.05, own));
	hrGloss = 1.5 * hrA.x * (1.0 + 0.4 * vary * (vHsR.z * 2.0 - 1.0)) * (1.0 + 0.45 * hrWet) + 0.2 * hrWet;
	hrGloss *= smoothstep(-0.12, 0.3, along); // the shine sits on the bend, not beside the parting
	// soaked, thin glints on single hairs, not a white sheet
	hrGloss *= mix(1.0, 0.2 + 1.7 * vHsR.z * vHsR.z * vHsR.z, 0.85 * hrWet);
	// the shine breaks up lock by lock: soaked, some shine and most do not
	hrGloss *= mix(1.0, 0.12 + 1.5 * smoothstep(0.45, 0.95, fract(vHsR.y * 7.31 + vHsA.y)), 0.9 * hrWet);
	hrGloss *= 0.75 + 0.3 * sin(lockR * 37.0 + along * 3.0 * (1.0 - hrWet)) * (1.0 - 0.5 * hrWet);
	// how much of the light gets down to it, past the hair above
	// (dark hair hides its own shadows: there they need less)
	hrOpen = mix(mix(0.3, 0.1, smoothstep(0.02, 0.3, max(material.diffuseColor.r, material.diffuseColor.g))), 1.25, pow(vHsK.z, 1.4));
	diffuseColor.a = vHsA.x;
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
attribute vec4 aTuft; // to the middle of its tuft, and the tuft's own number
uniform sampler2D hsTex;
uniform vec4 hsForm; // width, volume, curl radius, turns
uniform vec4 hsView; // pixels per unit at 1 m, links, strands, lock pull
uniform float hsWet;
uniform float hsLock; // how wide a lock is at its roots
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
	hsB = aBlend.xy * vec2(hsTogether(aGuide.y, last), hsTogether(aGuide.z, last));
	mat3 M = mat3(texelFetch(hsTex, ivec2(last + 1, g0), 0).xyz, texelFetch(hsTex, ivec2(last + 2, g0), 0).xyz, texelFetch(hsTex, ivec2(last + 3, g0), 0).xyz);
	vec3 start = hsPoint(0);
	vec3 off = texelFetch(hsTex, ivec2(0, g0), 0).xyz + M * aRoot - start;
	vec3 lock = M * aLock;
	vec3 up = normalize(M * aOut);
	vec3 line = hsPoint(min(k + 1, last)) - hsPoint(max(k - 1, 0));
	float reach = length(hsPoint(min(1, last)) - start) * hsView.y;
	vec3 T = normalize(line + up * 1e-6);
	// hair draws together toward its tips; soaked, all of it at once
	// a few hairs go their own way; a third are the bed: wide, dark, close to the head, so nothing shows through
	bool loose = aRand.x > 0.96, bed = aRand.w < 0.3 && aBlend.z > 0.85;
	float soak = hsWet * (1.0 - smoothstep(0.85, 0.95, hsView.w)); // spikes keep their points
	float pull = mix(hsView.w * smoothstep(0.0, 0.7, t) * (loose ? 0.15 : 1.0), (0.72 + 0.24 * t) * smoothstep(0.0, 0.3, t), soak);
	// locks lie over and under each other
	// (mostly the one that comes from further up lies on top, or a crown looks like scales)
	float high = bed ? 0.05 : loose ? 1.15 : 0.12 + 0.6 * aRand.y + 0.3 * aRand.w, lift = bed || loose ? high : 0.4 + 0.35 * high;
	float puff = hsForm.y * (1.0 - 0.93 * hsWet) * lift;
	// short soaked hair cannot reach the middle of its lock: it would lie there like a star
	vec3 tuft = M * aTuft.xyz, rest = lock - tuft;
	float gather = min(0.97, mix(hsView.w * 1.2 * smoothstep(0.0, 0.55, t) * (loose ? 0.15 : 1.0), (0.75 + 0.22 * t) * smoothstep(0.0, 0.3, t) * min(1.0, 0.3 * reach / max(length(tuft), 1e-5)), soak));
	pull *= mix(mix(0.8, 0.98, smoothstep(0.85, 0.95, hsView.w)), 0.65 * min(1.0, 0.17 * reach / max(length(rest), 1e-5)), soak);
	off *= 1.0 - 0.7 * soak * smoothstep(0.05, 0.5, t) * min(1.0, 0.17 * reach / max(length(off), 1e-5)); // soaked: the locks draw together too
	vec3 p = hsPoint(k) + off + tuft * gather + rest * pull + up * puff * (1.0 - exp(-5.0 * t)) * (1.0 - 0.35 * t);
	// curls turn together within a lock, and hang out straighter when wet
	float radius = hsForm.z * (1.0 - 0.55 * hsWet) * (0.7 + 0.6 * aRand.y);
	if (radius > 0.0) {
		vec3 a = normalize(cross(T, up + vec3(1e-4, 2e-4, 0.0))), b = cross(T, a);
		float seed = aRand.y * 6.2832 + (aTuft.w - 0.5) * 1.6 + (loose ? aRand.x * 40.0 : (aRand.x - 0.5) * 0.7);
		float turn = 6.2832 * hsForm.w * t + seed, grow = smoothstep(0.0, 0.18, t);
		p += (a * (cos(turn) - cos(seed)) + b * (sin(turn) - sin(seed))) * radius * grow;
		T = normalize(T * reach + (b * cos(turn) - a * sin(turn)) * radius * grow * 6.2832 * hsForm.w);
	}
	vec3 toEye = isOrthographic ? vec3(viewMatrix[0][2], viewMatrix[1][2], viewMatrix[2][2]) : cameraPosition - p;
	float far = isOrthographic ? 1.0 : max(length(toEye), 1e-3);
	vec3 side = normalize(cross(T, toEye) + vec3(1e-7));
	// thinner than a pixel would shimmer: from there on fewer hairs, as wide as a pixel, each leaving by narrowing
	float px = hsForm.x * hsView.x / far;
	float keep = clamp(px / 1.1, 0.06, 1.0);
	float rank = float(gl_InstanceID) / hsView.z;
	float stay = keep >= 1.0 ? 1.0 : 1.0 - smoothstep(keep * 0.75, keep, rank);
	// and at a hairline they are short and fine
	float ends = mix(0.3 + 0.35 * aRand.x, 1.0, smoothstep(0.05, 0.6, aBlend.z)) * mix(mix(0.86, 0.68, hsWet), 1.0, mix(0.4 * aRand.z + 0.6 * mix(aRand.y, aTuft.w, 0.5), 0.15 * aRand.z + 0.85 * mix(aRand.y, aTuft.w, 0.5), hsWet)); // a lock ends together
	float width = hsForm.x / sqrt(keep) * max(1.0, 1.1 / max(px / sqrt(keep), 1e-3)) * stay * (bed ? 3.0 : 0.6 * mix(0.2, 1.0, aBlend.z));
	// tips narrow, but not under a pixel: there they would break into dots
	float taper = 1.0 - smoothstep(ends * mix(0.86, 0.7, hsWet), ends, t) * 0.9;
	width *= max(taper, min(1.0, 0.9 * far / max(width * hsView.x, 1e-6))) * (t > ends + 1e-3 ? 0.0 : 1.0);
	#ifdef HS_SHADOW
		width *= 2.0; // a thin hair's shadow breaks into dots
	#endif
	hsGone = stay <= 0.0;
	hsP = p + side * position.x * width;
	// where it comes up it leans out of the head: lit like that, every root glints by itself
	hsT = normalize(T - up * dot(T, up) * (1.0 - smoothstep(0.1, 0.5, t)) * (1.0 - smoothstep(0.6, 0.9, dot(T, up))));
	// round the head, and soaked, round its own lock
	// (a lock is a round thing: a bright ridge, dark sides)
	float rim = min(1.0, length(lock) / hsLock), relief = smoothstep(0.02, 0.25, t);
	float edge = min(1.0, length(tuft) / (0.42 * hsLock));
	hsN = normalize(up * 1.15 - T * dot(up, T) * 0.6 - (normalize(lock + up * 1e-5) * rim * 0.6 + normalize(tuft + up * 1e-5) * edge * 0.6) * relief * mix(0.75, 1.1, hsWet) * mix(0.35, 1.0, smoothstep(1.0, 4.0, reach / hsLock)));
	// new hair at a crown comes up among the old: it is told apart only further down
	float under = mix(mix(0.75, 0.34 + 0.36 * aRand.w, aBlend.z), bed ? 0.3 : clamp(high * 0.85 + 0.2 * t, 0.0, 1.0), smoothstep(0.05, 0.45, t));
	under *= mix(1.0, loose ? 0.75 : 1.2 * (1.0 - 0.5 * edge * edge) * (1.0 - 0.35 * rim * rim), relief);
	hsA.y = aTuft.w;
	hsA.x = (1.0 - smoothstep(ends * 0.72, ends, t)) * mix(smoothstep(0.0, 0.25, t + 0.15 * aRand.z) * 0.7, 1.0, smoothstep(0.1, 0.7, aBlend.z));
	hsK = vec4(t, position.x * 2.0, under, px / sqrt(keep));
}
`;

/** @param {string} source a physical (or depth) vertex shader @param {boolean} lit */
export function strandVertex(source, lit) {
	const vary = lit ? 'varying vec2 vHsA;\nvarying vec3 vHsT;\nvarying vec3 vHsN;\nvarying vec4 vHsK;\nvarying vec4 vHsR;\n' : '';
	let s = source.replace('#include <common>', () => '#include <common>\n' + (lit ? '' : '#define HS_SHADOW\n') + 'vec2 hsA = vec2(1.0, 0.0);\n' + vary + STRAND_VERTEX).replace('#include <begin_vertex>', 'vec3 transformed = hsP;');
	if (lit)
		s = s
			.replace('#include <beginnormal_vertex>', 'hsStrand();\nvec3 objectNormal = hsN;')
			.replace('#include <project_vertex>', '#include <project_vertex>\nif (hsGone) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);\nvHsT = (viewMatrix * vec4(hsT, 0.0)).xyz;\nvHsN = (viewMatrix * vec4(hsN, 0.0)).xyz;\nvHsK = hsK;\nvHsA = hsA;\nvHsR = aRand;')
			// a shadow is looked up a little off the head: hair would speckle itself, its own depth is hsK.z
			.replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\n#if defined( USE_SHADOWMAP ) || NUM_SPOT_LIGHT_COORDS > 0\n\tworldPosition.xyz += normalize(hsN) * (hsForm.y + hsForm.x * 20.0);\n#endif');
	else s = s.replace('void main() {', 'void main() {\n\thsStrand();').replace('#include <project_vertex>', '#include <project_vertex>\nif (hsGone) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);');
	return s;
}
