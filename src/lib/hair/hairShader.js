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

// @ts-ignore - no bundled three type declarations (project-wide)
import { ShaderChunk } from 'three';
import { HAND_BODY, HAND_VARY, handOut, MAP_READ, MAP_SCALP, MAP_STRAND } from './hairMapShader.js';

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
#undef TP_WET_MIRROR // no puddle lies on a head: without the water's mirror (weather/wetShader.js) its wet skin is a smaller program
uniform vec4 hrA;
uniform vec4 hrB;
uniform vec3 hrTint;
#ifdef HS_DRY
const float hrWet = 0.0; // a program for dry hair alone (strandFragment): all that water does is times this, and a phone's chip then has none of it
#else
float hrWet = 0.0;
#endif
// Soaked, light hair loses far more than dark hair does: blond, copper and brown all come out near the same deep tone. The power that
// takes a colour there (hsPigment's; its own brightness to that power is what is left of it). One rule for all colours, scalp and strands.
float hrSoak(vec3 colour) {
	return clamp(-2.75 / log(clamp(dot(colour, vec3(0.3, 0.59, 0.11)), 0.004, 0.9)) - 0.61, 0.1, 4.5);
}
vec3 hrSoaked(vec3 colour) {
	vec3 c = clamp(colour, 0.004, 0.99);
	float more = hrSoak(colour);
	return colour * mix(pow(c, vec3(more)), vec3(pow(dot(c, vec3(0.3, 0.59, 0.11)), more)), 0.65); // the same mix as hsPigment, or a scalp is olive under brown hair
}
`;
const HEAD_LOOK_OWN = /* glsl */ `
uniform vec2 hrSpan;
uniform vec3 hrHangs; // a phone from near: how far the skin on either side of a face is in the shade of what hangs there, and from how far round (hairStrands.js nearShade)
uniform float hrFine; // a phone's short cut: how far its clipped sides are real hairs (hairStrands.js fineness)
uniform vec4 hrCap; // with strands on it only the scalp is hair: how far down, is the face free, half the depth, on: 1, clipped at the nape 1.25 (a crop 1.35), parted 2 (under 0.5: skin all over in the shade of fur, twice this deep)
uniform vec4 hrOwn; // the hair's own colour, on
uniform sampler2D hrNapeMap; // the short hairs of a clipped nape, how much of the skin they cover
uniform float hrBare; // no strands grew here (too many heads, a headset): nothing shades the scalp
varying vec3 vHrFlow;
varying vec3 vHrAt;
varying vec2 vHrUv;
`;
const HEAD_LOOK_AT = /* glsl */ `
// how far from the parting, in its own widths and a bit: it wanders, it is wider here and narrower there, and hairs lie over it
float hrLine(float x, float z) {
	return abs(x + 0.003 * sin(z * 31.0) + 0.006 * sin(z * 12.0 + 1.0)) * 11.0 / (1.0 + 0.35 * sin(z * 27.0 + 2.0)) + 1.095 + 0.012 * sin(z * 43.0 + 2.0 * sin(z * 19.0)); // never quite bare: a slit of skin glares between the roots
}
// how far inside the scalp's edge, in head heights
float hrHairline() {
	float front = min(1.0, max(0.0, vHrAt.z / hrCap.z * 1.4));
	// it ends hair by hair and fades: no ruler line across a forehead
	float round = atan(vHrAt.x, vHrAt.z);
	float edge = 0.015 * sin(round * 9.0) + 0.008 * sin(round * 23.0 + 1.0) - 0.006 * fract(sin(floor(round * 260.0) * 12.9898) * 43758.5453);
	// a clipped nape fades out over twice the way (strandsCore.js napeAt)
	float nape = hrCap.w > 1.1 && hrCap.w < 1.5 ? clamp(0.3 - 1.4 * vHrAt.z / hrCap.z, 0.0, 1.0) : 0.0;
	// soaked, the hair over it draws together into clumps, and between them the shade ends sooner: a straight end was a cap's edge
	float tooth = abs(sin(round * 9.0 + 1.9 * sin(round * 4.0 + 0.6))), clump = 0.6 + 0.4 * sin(round * 6.3 + 2.0);
	float room = hrCap.x * (1.0 - 0.6 * front * hrCap.y) + (0.28 - 0.08 * smoothstep(0.12, 0.45, hrOwn.w * dot(hrOwn.rgb, vec3(0.3, 0.59, 0.11)))) * nape + edge - (hrSpan.x - vHrAt.y) / hrSpan.y;
	// (and well before the locks do: a blurred shade seen between them is paint. The short hairs there are the edge)
	room -= hrWet * hrB.z * nape * (0.11 + 0.06 * tooth * clump);
	return room * (0.62 - 0.32 * nape); // (it fades out slowly: seen between fine hairs, a short fade is a painted line)
}
// Both are measured once and kept (hrMeasure, as soon as hrWet is known): Direct3D copies a function whole into every place that calls it, and with some
// sixteen copies of the hairline in one wet skin the driver gave up on the program and the picture was lost
float hrEdgeIs = 0.0;
float hrLineIs = 0.0;
void hrMeasure() {
	hrEdgeIs = hrHairline();
	hrLineIs = hrLine(vHrAt.x / hrSpan.y, vHrAt.z / hrSpan.y);
}
float hrRoom() {
	float room = hrEdgeIs;
	// and a parting is a thin line of skin: bare in its middle, in the shade of the hair right beside it, and here and there a hair lies over it
	float line = hrLineIs - clamp(0.75 + 1.5 * vHrAt.z / hrCap.z, 0.0, 1.0);
	return hrCap.w < 0.5 ? 1.0 : hrCap.w > 1.5 ? min(room, line) : room;
}
// a soaked parting: z = where it runs out into the forehead (no hair lies over the scalp's fade there: it was a brown wedge), x = beside it, where hair lies thin over the skin (1) or deep (0), y = the skin in its middle. It ends at the crown
vec3 hrParting() {
	float far = hrLineIs - 1.095;
	// (as narrow and uneven as a dry one, hrDry: it was a wide smooth wedge)
	float along = vHrAt.z / hrSpan.y, half1 = 0.22 + 0.06 * sin(along * 53.0 + 2.0 * sin(along * 21.0));
	vec3 part = vec3(1.0 - smoothstep(1.2, 2.8, far), (0.6 + 0.2 * sin(along * 37.0) * sin(along * 83.0 + 1.0)) * (1.0 - smoothstep(0.0, half1, far)) * smoothstep(0.031, 0.081, hrEdgeIs), (1.0 - smoothstep(0.1, 0.6, far)) * (1.0 - smoothstep(0.04, 0.1, hrEdgeIs))) * smoothstep(-1.0, -0.6, vHrAt.z / hrCap.z);
	return hrCap.w < 1.5 ? vec3(0.0) : part;
}
// 1 = the front of a soaked short back and sides: its first locks lie on their roots, and the scalp is dark from the very first row, or it showed between them as holes
float hrFront() {
	return hrCap.w > 1.3 && hrCap.w < 1.5 ? hrWet * hrB.z * clamp(1.4 * vHrAt.z / hrCap.z + 0.1, 0.0, 1.0) : 0.0;
}
// how much of the water's film on skin is left here: none under hair, all of it below the hairline
float hrFilm() {
	float soon = hrFront();
	return hrCap.w < 0.5 ? 1.0 : 1.0 - smoothstep(0.03 - 0.03 * soon, 0.12 - 0.07 * soon, hrEdgeIs); // (beside a parting: the hairline alone; without one hrRoom is just that)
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
	#ifdef TP_HAIR_COUNT
		// Hairs between here and the light (hairCount.js), and what they leave of it: hsClear = straight through a gap, hsMild = from hair
		// to hair, in the hair's own colour (dual scattering, Zinke 2008). Blond glows deep down, black is dark after two hairs.
		float hits = hsToward(L);
		// the shine ends where the hair above it does: not at the same height on every lock
		hits *= mix(0.65 + 0.7 * vHsR.y, 1.0, hrWet);
		float hsClear = hsGaps(vec3(hits)).x;
		vec3 hsMild = 0.7 * max(hsGaps(hits * (1.0 - hsPass)) - hsClear, 0.0), hsAll = hsMild + hsClear;
		float lit = hsClear;
	#else
	float lit = smoothstep(-0.2, 0.4, NoL);
	#endif
	vec3 colour = max(material.diffuseColor, vec3(1e-3));
	float s = sL + sV;

	float f = hrFresnel(sqrt(saturate(0.5 + 0.5 * dot(V, L))));
	vec3 own = colour / max(max(colour.r, colour.g), colour.b);
	#ifdef TP_HAIR_COUNT
		// water shines white, whatever colour is under it
		float ownShare = 0.55 * (1.0 - hrWet);
	#else
		float ownShare = 0.55 + 0.2 * hrWet, ownWater = 0.65, glint = 0.17;
	#endif
	vec3 spec = mix(vec3(1.0), own, ownShare) * hrLobe(hrWide, s + 2.0 * hrShift) * HR_WHITE * cosHalf * f * lit;

	f = hrFresnel(cosD * 0.5);
	#ifdef TP_HAIR_COUNT
		// light that went round between hairs comes from everywhere: the coloured lobes widen with it
		float single = hrWide;
		hrWide = sqrt(single * single + 0.04 * min(hits, 6.0) * hsMild.g / max(hsAll.g, 1e-4));
		vec3 mass = hsAll;
	#else
		float mass = lit;
	#endif
	spec += HR_SHEEN * (1.0 - f) * (1.0 - f) * f * mass * pow(colour, vec3(0.6 / cosD)) * hrTint * HR_COLOURED;
	#ifdef TP_HAIR_STRANDS
		// water runs round each soaked lock and mirrors the light
		#ifndef TP_HAIR_COUNT
		spec += mix(vec3(1.0), own, ownWater) * hrWet * glint * lit * pow(saturate(dot(geometryNormal, normalize(L + V))), 90.0);
		#endif
	#endif
	spec *= hrGloss;
	#ifdef TP_HAIR_COUNT
		#ifdef HS_PLAIN
		float line = hrWet > 0.0 && hsSunny > 1.0 && dot(directLight.color, vec3(1.0)) > 0.0 ? (hsSunny - 1.0) * hsLine(L, V, hrT) : 0.0;
		#else
		float line = hrWet > 0.0 && dot(directLight.color, vec3(1.0)) > 0.0 ? hsLine(L, V, hrT) : 0.0;
		#endif
		if (line > 0.0) spec += mix(vec3(1.0), own, mix(0.55 + 0.3 * hsSoaked, vHsL.w > 1.0 ? 0.3 + 0.25 * hsClump : hsBand > 0.5 ? 0.3 : 0.7, hsGlint)) * (vHsL.w > 1.0 ? 0.45 : 0.2) * line * max(hsGaps(vec3(0.45 * hsTowardAll(L))), vec3(0.5 * hsClump * hsLower));
	#endif
	#ifdef TP_HAIR_STRANDS
		// soaked, the coat lies smooth: one broad band of shine in the hair's own colour goes round the head
		#ifndef TP_HAIR_COUNT
		spec += mix(vec3(1.0), own, 0.8) * hrWet * 0.022 * hrLobe(0.07, s + 0.06) * cosHalf * lit * lit * (0.3 + 0.7 * hrGloss);
		#endif
		// a hair is thinner than the glint on it: past this it only makes dotted lines
		spec = spec / (1.0 + 0.9 * max(max(spec.r, spec.g), spec.b) * (1.0 + 1.5 * hrWet));
	#endif

	#ifdef TP_HAIR_COUNT
		vec3 thin = hsAll * (1.0 - 0.65 * hrWet); // the glow against the sun is where little hair is in the way; water swallows most of it
	#elif defined( DOUBLE_SIDED ) && !defined( TP_HAIR_STRANDS )
		float thin = 1.0;
	#else
		float thin = (1.0 - NoV) * (1.0 - NoV) * smoothstep(-0.9, 0.0, NoL);
	#endif
	float a = 1.0 / (1.19 / cosD + 0.36 * cosD);
	float h = cosHalf * (1.0 + a * (0.6 - 0.8 * cosPhi));
	f = hrFresnel(cosD * sqrt(saturate(1.0 - h * h)));
	spec += hrLobe(hrWide * 0.5 + 0.1, s - hrShift) * exp(-3.65 * cosPhi - 3.98) * (1.0 - f) * (1.0 - f) * thin * hrB.y * pow(colour, vec3(0.5 * sqrt(max(0.0, 1.0 - h * h * a * a)) / cosD));

	#ifdef TP_HAIR_COUNT
		hrWide = single;
	#endif

	// what bounces about between the strands: wrapped, and it picks up colour where it is thin
	float wrap = 0.5 * hrB.y * (1.0 - 0.6 * hrWet);
	float d = saturate((dot(mix(geometryNormal, hrFacing(V, geometryNormal), 0.3), L) + wrap) / ((1.0 + wrap) * (1.0 + wrap)));
	#ifdef TP_HAIR_COUNT
		reflectedLight.directDiffuse += directLight.color * colour * RECIPROCAL_PI * mix(d, 0.5, 0.35) * hsAll;
	#else
	reflectedLight.directDiffuse += directLight.color * colour * RECIPROCAL_PI * d * hrOpen;
	#endif
	reflectedLight.directSpecular += directLight.color * spec * hrOpen;
}
void RE_IndirectSpecular_Hair(const in vec3 radiance, const in vec3 irradiance, const in vec3 clearcoatRadiance, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in PhysicalMaterial material, inout ReflectedLight reflectedLight) {
	if (!hrOn) {
		RE_IndirectSpecular_Physical(radiance, irradiance, clearcoatRadiance, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight);
		return;
	}
	#ifdef TP_HAIR_COUNT
		// the sky gets in the same way, from the side the hair faces
		float around = hsFace(geometryNormal), hsSky = exp(-0.5 * around);
		reflectedLight.indirectDiffuse += material.diffuseColor * irradiance * RECIPROCAL_PI * hsGaps(0.5 * around * (1.0 - hsPass)) * mix(0.6, 1.0, exp(-0.3 * around));
	#else
		float hsSky = 1.0;
	reflectedLight.indirectDiffuse += material.diffuseColor * irradiance * RECIPROCAL_PI * hrOpen;
	#endif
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
		reflectedLight.indirectSpecular += env * min(hrGloss, 3.0) * hrOpen * hsSky;
	#endif
}
#ifdef TP_HAIR_COUNT
	// light from all round shines on it too, not only from a picture of the sky: soaked hair away from the sun is not black
	void RE_IndirectDiffuse_Hair(const in vec3 irradiance, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in PhysicalMaterial material, inout ReflectedLight reflectedLight) {
		RE_IndirectDiffuse_Physical(irradiance, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight);
		if (!hrOn) return;
		// mostly in the hair's own colour, and no bright rim: a white one makes it look grey haired
		vec3 own = material.diffuseColor / max(max(max(material.diffuseColor.r, material.diffuseColor.g), material.diffuseColor.b), 1e-3);
		reflectedLight.indirectSpecular += mix(vec3(1.0), own, 0.7 * (1.0 - hrWet * hrWet * hrWet * hrWet)) * irradiance * RECIPROCAL_PI * min(mix(0.12, 0.3, hrWet), hrFresnel(abs(dot(geometryNormal, geometryViewDir)))) * min(hrGloss, 2.0) * hrOpen * exp(-0.5 * hsFace(geometryNormal)) * 0.3 * (1.0 + 2.0 * hrWet)
			// dry, it shines by how much of the sky a hair mirrors: brighter where the hair bends over, dark where it turns in
			* mix(vHsSky, 1.0, hrWet);
		// light from all round goes from hair to hair and comes out again: the outer ones are lighter than their paint, not near black
		vec3 lit = hsPigment(material.diffuseColor, mix(0.8, 0.45, smoothstep(0.25, 0.95, vHsK.z) * (1.0 - 0.6 * smoothstep(0.7, 1.0, vHsK.x)) * (1.0 - hrWet) * (1.0 - vHsF)));
		reflectedLight.indirectDiffuse += max(lit - material.diffuseColor, vec3(0.0)) * irradiance * RECIPROCAL_PI * exp(-0.3 * hsFace(geometryNormal));
		// and the sky, from above, in the same one line on each lock: all the shine there is on the side away from the light
		// (and from the side the hair hangs on: straight up, a bob's own crown is in the way, and its back was black)
		// (short hair lies on the skull and its lower back faces no sky: there it mirrors what is level with it)
		vec3 above = normalize(normalize(viewMatrix[1].xyz) * mix(1.0, 0.3, clamp(hsThread - 1.0, 0.0, 1.0)) + 0.9 * hsAway);
		#ifdef HS_PLAIN
		float line = hrWet > 0.0 && hsSunny < 1.0 ? (1.0 - hsSunny) * hsLine(above, geometryViewDir, hrT) : 0.0; // a phone: the sky's line only where no sun is
		#else
		float line = hrWet > 0.0 ? hsLine(above, geometryViewDir, hrT) : 0.0;
		#endif
		if (line > 0.0) reflectedLight.indirectSpecular += mix(vec3(1.0), own, mix(0.55 + 0.3 * hsSoaked, vHsL.w > 1.0 ? 0.3 + 0.25 * hsClump : hsBand > 0.5 ? 0.3 : 0.7, hsGlint)) * (vHsL.w > 1.0 ? 1.1 : 1.4 * mix(1.0, 2.2, clamp(hsThread - 2.0, 0.0, 1.0))) * line * irradiance * RECIPROCAL_PI * max(hsGaps(vec3(0.1 * hsMix(hsCountTurn * (above * mat3(viewMatrix))))), vec3(0.5 * hsClump * hsLower));
	}
	#undef RE_IndirectDiffuse
	#define RE_IndirectDiffuse RE_IndirectDiffuse_Hair
#endif
#undef RE_Direct
#define RE_Direct RE_Direct_Hair
#undef RE_IndirectSpecular
#define RE_IndirectSpecular RE_IndirectSpecular_Hair
`;

const BODY = /* glsl */ `
hrPaint(material.diffuseColor);
hrMeasure();
hrOn = hrHere();
vec3 hrBareSkin = material.diffuseColor, hrSkin = hrBareSkin;
// a dry parting: skin, soft at both sides, in one kind of shading all over. Two in turn made a dashed line down its middle
float hrDry = 0.0, hrBeside = 0.0;
if (hrCap.w > 1.5 && hrWet * hrB.z < 0.5 && hrEdgeIs > 0.11) {
	hrOn = true;
	float far = hrLineIs - 1.095;
	float here = clamp(0.75 + 1.5 * vHrAt.z / hrCap.z, 0.0, 1.0);
	float along = vHrAt.z / hrSpan.y; // it is never equally wide or bare, and fades out at both ends
	hrDry = (0.62 + 0.2 * sin(along * 37.0) * sin(along * 83.0 + 1.0)) * (1.0 - smoothstep(0.0, 0.135 + 0.045 * sin(along * 53.0 + 2.0 * sin(along * 21.0)), far)) * here * smoothstep(0.11, 0.17, hrEdgeIs) * (1.0 - 2.0 * hrWet * hrB.z);
	hrBeside = far < 0.6 && here > 0.0 ? 1.0 : 0.0;
}
if (hrOwn.w > 0.5) hrSkin *= min(0.2, 0.07 + 0.5 * dot(hrOwn.rgb, vec3(0.3, 0.59, 0.11))); // skin in a soaked parting: dark hair lets less light down to it
else hrSkin *= 0.2;
hrSkin = mix(material.diffuseColor, hrSkin, smoothstep(0.03, 0.15, hrEdgeIs)); // and out on the forehead it is skin like the rest
vec3 hrPart = hrWet * hrB.z * hrParting();
hrPart.y = max(hrPart.y, 0.9 * hrPart.z);
vec3 hrHoney = mix(vec3(1.0), vec3(0.6, 0.5, 0.46), clamp(hrOwn.w - 1.0, 0.0, 1.0) * hrWet * hrB.z); // under soaked blond curls (hrOwn.w over 1) the scalp has their colour: it was mustard
float hrDeep = hrCap.w > 1.5 ? 1.0 : 1.0 - 0.6 * hrWet * hrB.z; // short hair is darker still (vHsL.y), and shows more of the skin under it
// The soaked scalp under long hair is ONE matte thing from the crown to the forehead. Lit as hair here and as skin there, the parting ended in a hard step
bool hrMatte = hrCap.w > 1.5 && hrBare < 0.5 && hrWet * hrB.z > 0.5;
// and so is that of short and standing hair: between pale spikes the part lit as hair ended in a bright scalloped edge
bool hrShort = hrCap.w > 1.1 && hrCap.w < 1.5 && hrBare < 0.5;
// light hair lets the light through to the scalp: dark there, short or standing hair had a painted band at the nape
float hrNape = hrCap.w > 1.1 && hrCap.w < 1.5 ? clamp(0.3 - 1.4 * vHrAt.z / hrCap.z, 0.0, 1.0) : 0.0;
float hrPale = hrCap.w > 1.1 && hrCap.w < 1.5 && hrOwn.w > 0.5 ? mix(0.8 * hrNape, 1.2, smoothstep(0.12, 0.45, dot(hrOwn.rgb, vec3(0.3, 0.59, 0.11)))) * (1.0 - hrWet * hrB.z) : 0.0; // (dark hair too, at a nape: only short hairs lie on it)
if (hrMatte || hrShort) hrOn = false;
// Under 455 to 230 pixels of head a nape's short hairs are finer than a pixel: the drawn ones leave (tone in the strands), and the scalp's picture of the very
// same hairs takes over (hairNape.js). Its smaller copies average them; that alone was a smudge
float hrTone = 0.0;
vec3 hrToned = hrBareSkin, hrStrokeIs = hrBareSkin;
float hrStroke = 0.0;
vec2 hrNapeAt = vec2(0.5 + atan(vHrAt.x, -vHrAt.z) / (6.2832 * 0.62), ((hrSpan.x - vHrAt.y) / hrSpan.y - 0.35) / 0.65);
vec2 hrNapeX = dFdx(hrNapeAt), hrNapeY = dFdy(hrNapeAt);
// how much of the head a pixel is wide: by the picture's own step, the same on every face. Measured on each face as it leans, some of a head's faces had the
// strokes and the ones beside them had none: dark patches with straight edges
float hrFar = isOrthographic ? 1.0 : vViewPosition.z;
float hrShare = length(dFdx(vHrAt)) / max(length(dFdx(vViewPosition)), 1e-9) * abs(dFdx(vViewPosition.x / hrFar)) * hrFar / hrSpan.y;
if (hrNape > 0.0 && hrBare < 0.5 && hrOwn.w > 0.5) {
	#ifdef TP_HAIR_LOW
	bool hrFinely = textureSize(hrNapeMap, 0).x > 1000; // a phone's short cut: laid as fine as its hairs are (hairNape.js FINE), it stands for them from near too, dry and wet
	float hrSoft = hrFinely ? 16.0 : 5.0;
	#else
	const float hrSoft = 5.0;
	#endif
	float mean = textureGrad(hrNapeMap, hrNapeAt, hrSoft * hrNapeX, hrSoft * hrNapeY).r, here = textureGrad(hrNapeMap, hrNapeAt, 0.6 * hrNapeX, 0.6 * hrNapeY).r;
	// denser and denser toward the long hair over it, so that no hard dark edge is left there
	float close = 1.0 - smoothstep(0.0, 0.55, hrNapeAt.y), dense = 1.0 + 2.5 * close * (1.0 + hrWet * hrB.z) + 1.6 * hrWet * hrB.z;
	#ifdef TP_HAIR_LOW
	if (hrFinely) dense = (1.0 + 0.3 * close) * (1.0 + hrFine); // (a fine head has twice of them)
	#endif
	mean = 1.0 - pow(1.0 - mean, dense); here = 1.0 - pow(1.0 - here, dense);
	float light = dot(hrOwn.rgb, vec3(0.3, 0.59, 0.11)), soaked = hrWet * hrB.z, on = smoothstep(0.0022, 0.0035, hrShare);
	#ifdef TP_HAIR_LOW
	if (hrFinely) on = mix(1.0, mix(max(on, 0.68), 1.0, smoothstep(0.3, 0.7, soaked)), hrFine); // under a fine head's real ones it is the ground; // a phone's few hairs are too wide for a nape: flat chips, soaked black scales
	#endif
	hrTone = mean * on;
	// and round that mean each stroke is clearer, in the hair's own colour: in the mean's, which is lighter, dark ones could not be seen
	hrStroke = clamp(mix(mix(1.7, 2.8, smoothstep(0.04, 0.4, light)), 1.0, soaked) * (here - mean), -mean, 1.1 * mean) * on; // (never clearer than what is round it: one standing alone is a dot, a heap is a clot)
	hrStrokeIs = mix(hrOwn.rgb * mix(0.5, 1.9, smoothstep(0.04, 0.4, light)), hrSoaked(hrOwn.rgb) * hrDeep, soaked);
	// over 1: hair is lit from all its sides, skin is not. Dark hair gains the most by it
	hrToned = mix(1.4 * pow(max(dot(hrOwn.rgb, vec3(0.3, 0.59, 0.11)), 0.004), -0.35) * hrOwn.rgb, 2.0 * hrSoaked(hrOwn.rgb) * hrDeep, hrWet * hrB.z);
	hrToned = mix(hrToned, min(hrToned, 1.6 * hrOwn.rgb), 0.8 * close); // and as dark as that hair
	// a bright colour by hand has dark strokes, as brown has: pale ones on pale skin had no depth (hairMapShader.js)
	float hand = hrHand * (1.0 - soaked) * smoothstep(0.04, 0.2, light);
	hrStrokeIs = mix(hrStrokeIs, 0.35 * hrOwn.rgb, hand);
	hrToned *= 1.0 - 0.3 * hand;
	#ifdef TP_HAIR_LOW
	if (hrFinely) hrTone *= 1.0 - 0.25 * soaked; // each lets some skin through
	#endif
}
if (!hrOn) {
	// skin showing through hair that thins out
	float soon = hrFront(), under = smoothstep(-0.05 + 0.03 * soon, 0.11 - 0.075 * soon, hrRoom());
	// soaked, hair closes over most of a parting: thin and soft, no line of beads. The parting only, not the skin below the hairline
	if (hrCap.w > 1.5) under = max(under, hrWet * hrB.z * smoothstep(-0.45, 0.11, hrRoom()) * smoothstep(0.031, 0.081, hrEdgeIs));
	under *= under * (1.0 - 0.8 * hrPart.z);
	float shade2 = 0.0;
	if (hrHangs.x + hrHangs.y > 0.0) {
		float down1 = (hrSpan.x - vHrAt.y) / hrSpan.y, from2 = hrHangs.z + 0.06 * (1.0 - smoothstep(0.2, 0.42, down1)) + 0.018 * sin(down1 * 26.0 + 1.0); // (no ruler line down a cheek)
		// its edge runs with the hairs that hang there, and in it are some more, dim: an even dark pool was a hole
		float round2 = abs(vHrAt.x) / max(length(vHrAt.xz), 1e-4);
		if (round2 > from2 && down1 > 0.12 && down1 < 0.75) {
			float a2 = (round2 + 0.022 * sin(down1 * 21.0 + 0.6)) * 95.0, b2 = (round2 - 0.026 * sin(down1 * 17.0 + 2.4)) * 61.0;
			vec2 own2 = fract(sin(floor(vec2(a2, b2)) * 12.9898) * 43758.5453), line2 = 1.0 - smoothstep(vec2(0.08), vec2(0.34), abs(fract(vec2(a2, b2)) - 0.5));
			float hangs2 = (vHrAt.x > 0.0 ? hrHangs.y : hrHangs.x) * smoothstep(from2 + 0.03, from2 + 0.13, round2 + 0.022 * sin(down1 * 21.0 + 0.6) * (1.0 - smoothstep(0.42, 0.55, down1)) - (hrHangs.z < 0.7 ? 0.14 : 0.0) * smoothstep(0.45, 0.75, down1)) * smoothstep(0.12, 0.25, down1) * (1.0 - smoothstep(0.5, 0.75, down1));
			vec3 skin2 = max(material.diffuseColor, vec3(1e-3)), dim2 = max(hrOwn.w > 0.5 ? hrOwn.rgb : skin2, vec3(1e-3)) * (0.42 + 0.5 * hangs2 * max(line2.x * own2.x * own2.x, line2.y * own2.y * own2.y));
			material.diffuseColor = skin2 * pow(dim2 / skin2, vec3(0.95 * hangs2 * (1.0 - under))); // (half way it is brown, not grey)
			shade2 = hangs2;
		}
	}
	material.diffuseColor = mix(material.diffuseColor, 0.5 * mix(hrOwn.w > 0.5 ? hrOwn.rgb : material.diffuseColor, hrSoaked(hrOwn.w > 0.5 ? hrOwn.rgb : material.diffuseColor) * hrHoney * hrDeep, hrWet * hrB.z), 0.92 * under);
	// and in its shade: a wet parting glittered like a row of beads
	under = max(under, shade2);
	material.specularColor *= 1.0 - under;
	material.specularColorBlended *= 1.0 - under;
	material.specularF90 *= 1.0 - under;
	material.diffuseColor *= (1.0 - 0.32 * under) * (1.0 + hrPale * under); // as dark as the scalp under the hair (hrOpen), or the skin has a dark rim
	if (hrShort) material.diffuseColor *= mix(1.0, 0.2, hrWet * hrB.z * smoothstep(0.09 - 0.07 * soon, 0.25 - 0.19 * soon, hrRoom())); // deep between soaked locks
	if (hrMatte) material.diffuseColor = mix(material.diffuseColor, 0.33 * hrSoaked(hrOwn.w > 0.5 ? hrOwn.rgb : hrBareSkin) * hrHoney * mix(1.0, 0.2, smoothstep(0.09, 0.25, hrRoom()) * (1.0 - hrPart.x)), smoothstep(0.04, 0.16, hrEdgeIs)); // by the way to the forehead only: by hrRoom it changed inside the parting, a thin line and a notch
	material.diffuseColor = mix(material.diffuseColor * (1.0 + 0.5 * hrPart.x * under), hrSkin, hrPart.y);
	material.diffuseColor = max(mix(material.diffuseColor, hrToned, hrTone) + hrStroke * (hrStrokeIs - material.diffuseColor), vec3(0.0));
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
		if (hrBeside > 0.5) { // beside a parting hair lies across it: round the head's middle, these lines would run along it
			across = 0.45 * vHrAt.z / hrSpan.y + 0.5;
			wide = fwidth(across);
			flow = cross(normal, vHrFlow);
		}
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
	bool scalp = hrCap.w > 0.5 && hrBare < 0.5; // it lies in the shade of its hair
	if (scalp) shade = mix(shade, hrSoaked(shade) * hrHoney * hrDeep * mix(1.0, 0.2, smoothstep(0.09, 0.25, hrRoom()) * (1.0 - hrPart.x)), wet); // deep between the locks it is the darkest thing there, or it shines through like gold and it gets as dark as that when wet
	else shade = pow(max(shade, vec3(1e-4)), vec3(1.0 + 0.15 * wet)) * (1.0 - 0.4 * wet);
	// a parting is skin in the shade of wet hair, and the roots go over into it: dark as between the locks it was a black star
	if (scalp) shade = mix(shade * (1.0 + 0.5 * hrPart.x), hrSkin / 0.33, hrPart.y);
	if (scalp) shade *= 1.0 + hrPale;
	// what light reaches that skin came through the hair beside it: dark or red hair makes it dark and red. As light as a face it lay there like a stick,
	// but under dark hair it must still be seen
	vec3 hrThrough = sqrt(max(hrOwn.w > 0.5 ? hrOwn.rgb : hrBareSkin, vec3(0.0)));
	shade = mix(shade, hrBareSkin * 1.35 * min(vec3(1.0), 0.7 * max(0.0, 1.0 - 2.0 * dot(hrThrough, vec3(0.3, 0.59, 0.11))) + 1.35 * mix(vec3(dot(hrThrough, vec3(0.3, 0.59, 0.11))), hrThrough, 0.4)), hrDry);
	material.diffuseColor = shade;
	material.diffuseContribution = shade;
	normal = normalize(normal + side * (0.35 * vary * (0.6 * mid + 0.4 * fine) * (1.0 - 0.7 * wet) + 1.3 * at * draw));
	hrT = normalize(hrT - normal * dot(hrT, normal));
	hrShift = hrA.z + 0.09 * vary * strand * (1.0 - 0.5 * wet);
	hrWide = hrA.y * (1.0 - 0.45 * wet);
	hrGloss = hrA.x * (1.0 + 0.5 * vary * strand) * (1.0 + 0.8 * wet) + 0.15 * wet;
	float skin = hrCap.w > 0.5 ? 0.0 : hrCap.w; // and the skin under fur in that of the fur
	hrOpen = (1.0 - 0.75 * gap) * (scalp ? 0.33 : 1.0 - 1.4 * skin);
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
if (hrVeil.w > 0.0 && !hrOn) material.diffuseColor = material.diffuseContribution = mix(material.diffuseColor, hrVeil.rgb, 0.9 * hrVeil.w);
#include <lights_fragment_begin>
#if defined( RE_IndirectDiffuse ) && ! defined( TP_HAIR_LOW )
	if (!hrOn) irradiance *= 1.0 + 9.0 * hrVeil.w * hrUnder; // of the light from all round only: at night it does not glow
#endif
`;

/** (written out, no loop and no way out half way: Windows' compiler warns of the two together) */
const READS = [0, 1, 2, 3].flatMap((j) => [0, 1, 2, 3].map((i) => `sum += wx[ ${i} ] * wy[ ${j} ] * textureLod( map, vec3( x[ ${i} ], y[ ${j} ], p.z ), 0.0 );`)).join('\n\t');

/** The wearing head reads the shadow of its hair softly. Hairs are far thinner than a pixel of a sun's map (1.5 cm and more), so they hit some and
 * miss others, and beside a face that was dirt with square steps. 7 x 7 of its pixels under one smooth hump, in 16 reads (the card mixes four each;
 * the usual weights for that, by I. Castano). cinematic/hairCover.js softShadows is the same */
const SOFT_SHADOW = /* glsl */ `
#if defined( USE_SHADOWMAP ) && defined( SHADOWMAP_TYPE_PCF )
float hrGetShadow( sampler2DShadow map, vec2 size, float strength, float bias, float radius, vec4 coord ) {
	vec3 p = coord.xyz / coord.w;
	#ifdef USE_REVERSED_DEPTH_BUFFER
		p.z -= bias;
	#else
		p.z += bias;
	#endif
	bool known = p.x >= 0.0 && p.x <= 1.0 && p.y >= 0.0 && p.y <= 1.0 && p.z <= 1.0;
	vec2 at = floor( p.xy * size + 0.5 ), s = p.xy * size + 0.5 - at;
	vec4 wx = vec4( 6.0 - 5.0 * s.x, 28.0 - 11.0 * s.x, 17.0 + 11.0 * s.x, 1.0 + 5.0 * s.x ), wy = vec4( 6.0 - 5.0 * s.y, 28.0 - 11.0 * s.y, 17.0 + 11.0 * s.y, 1.0 + 5.0 * s.y );
	vec4 x = ( vec4( 5.0 - 4.0 * s.x, 16.0 - 4.0 * s.x, 5.0 + 7.0 * s.x, s.x ) / wx + vec4( -3.5, -1.5, 0.5, 2.5 ) + at.x ) / size.x;
	vec4 y = ( vec4( 5.0 - 4.0 * s.y, 16.0 - 4.0 * s.y, 5.0 + 7.0 * s.y, s.y ) / wy + vec4( -3.5, -1.5, 0.5, 2.5 ) + at.y ) / size.y;
	float sum = 0.0;
	${READS}
	return known ? mix( 1.0, sum / 2704.0, strength ) : 1.0;
}
#else
	#define hrGetShadow getShadow
#endif
`;

/** @param {string} source a physical fragment shader, its includes not resolved yet @param {boolean} low */
export function hairFragment(source, low) {
	// (a phone's hair throws no shadow)
	if (!low) source = source.replace('#include <shadowmap_pars_fragment>', () => SOFT_SHADOW + ShaderChunk.shadowmap_pars_fragment.replace('cascadeShadow = getShadow(', 'cascadeShadow = hrGetShadow(') + '\n#if defined( USE_SHADOWMAP ) && defined( SHADOWMAP_TYPE_PCF )\n#define getShadow hrGetShadow\n#endif\n');
	return (low ? '#define TP_HAIR_LOW\n' : '') + HEAD + HEAD_LOOK_OWN + MAP_READ + MAP_SCALP + HEAD_LOOK_AT + (low ? '' : 'uniform float hrMark;\n') + source.replace('#include <lights_physical_pars_fragment>', () => PARS).replace('#include <lights_fragment_begin>', () => BODY)
		// a crop's scalp shows between its hairs: marked as they are (hsMark), or each gap is a dark dot of corner shadow
		.replace('#include <dithering_fragment>', (all) => all + (low ? '' : '\n\tif (hrMark < 1.0 && hrCap.w > 1.3 && hrCap.w < 1.4) gl_FragColor.a *= mix(1.0, hrMark, clamp(max(smoothstep(-0.02, 0.06, hrRoom()), 2.0 * hrTone), 0.0, 1.0));'));
}

// ---- real strands (hairStrands.js): the same light, each hair with its own direction --------------------------

/** dry, water's numbers are nought: said beforehand, all that is times them drops out of the program @param {string} s */
const waterless = (s) => s.replace(/uniform float (hsWet|hsSoaked|hsSplit|hsClump);/g, 'const float $1 = 0.0;');

/** what a corner hands on for dry hair, packed: way + skin, out + sky, the hair's own numbers + its share of the line (the same all over a hair, so read
 * without centroid) */
const DRY_VARY = `centroid varying vec4 vHsA;
centroid varying vec4 vHsB;
varying vec4 vHsP;
#define vHsT vHsA.xyz
#define vHsF vHsA.w
#define vHsN vHsB.xyz
#define vHsSky vHsB.w
`;

// centroid: on a hair smaller than a pixel the card reads a value past the hair's corners otherwise, far past them: black and white dots
const STRAND_HEAD = /* glsl */ `
#define TP_HAIR_STRANDS
uniform float hsWet;
uniform float hsGlint;
uniform float hsBand;
uniform float hsDamp;
uniform float hsPale; // how light its hair is, for curls: soaked, light hair is told wet by its shine
uniform float hsCurls; // 0 = its straight cut, 1 = a head of curls
uniform float hsSoaked; // times hsWet: 0 = tidy, 1 = soaked through
uniform float hsClump; // soaked long hair on a computer: a few heavy clumps
uniform float hsThread; // 1 = a soaked lock's shine is a smooth thread (crop, spikes, long), 0 = as a bob and curls have it
#ifdef HS_DRY
// the same values in fewer vectors (DRY_VARY): each vector costs a phone time in every pixel
${DRY_VARY}#define vHsR vec4(vHsP.xyz, 0.0)
#define vHsL vec4(0.0, vHsP.w, 1.0, 1.0)
#else
centroid varying vec3 vHsT;
centroid varying vec3 vHsN;
centroid varying vec4 vHsR;
centroid varying float vHsF; // how much of it is the skin under it: a hair finer than a pixel
#endif
centroid varying vec4 vHsK; // along, across, depth under the coat, width in pixels
uniform vec3 hsSkin;
#ifdef HS_FRINGE
centroid varying float vHsC; // how much of its pixels the hair really covers
#endif
`;

const STRAND_BODY = /* glsl */ `
{
	// at the rim of a sliver the card reads past its corners, far past them: unclamped, the powers below turn that into black dots
	float along = clamp(vHsK.x, 0.0, 1.0);
	#ifndef HS_DRY
	hrWet = hsWet * hrB.z;
	#endif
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
	#ifdef TP_HAIR_COUNT
		// Hair differs by how much pigment is in it, not by brightness: a lock has more than the next, a root more than its bleached
		// tip, and soaked, light stays in for longer. More of it is a deeper colour, never a greyer one.
		float light = dot(material.diffuseColor, vec3(0.3, 0.59, 0.11)); // the same step in pigment shows far more in dark hair
		float soaked = 1.0 + hrSoak(material.diffuseColor);
		float much = 1.0 + (0.7 * r * (1.0 + 3.0 * light) + 1.5 * lockR * mix(0.4, 1.0, max(hrWet, smoothstep(0.35, 0.8, abs(vHsL.y)))) * (0.25 + 4.5 * light)) * vary + mix(0.35, -0.35, along);
		much = mix(much, max(0.5, 1.0 + 0.3 * (much - 1.0)), hrWet); // water evens hair out: no soaked hair is lighter than a dry one
		vec3 shade = hsPigment(material.diffuseColor, much * (1.0 + hrWet * (soaked * soaked * (1.0 + (0.8 + 1.2 * light) * (1.0 - abs(vHsL.y))) - 1.0)));
		hsAway = normalize(-vViewPosition - (viewMatrix * vec4(hsRound.xyz, 1.0)).xyz);
		// a soaked lock is one round thing: darker toward its sides, whichever hair lies there, and the next one starts in the dark
		if (hrWet > 0.0) hsRound1 = hsRope(hrT);
		float aslant = hrWet > 0.0 ? dot(hsRound1, side) : 0.0; // (dry, nothing of a soaked lock is worked out: all of it would be times nothing)
		shade *= 1.0 - mix(mix(0.35, 0.7, own), 0.9, 0.6 * hsSoaked) * (1.0 - 0.5 * hsClump) * hrWet * aslant * aslant; // softer from afar, or it flickers as the head turns
		// soaked through, what lies between and behind the clumps is next to black: they stand apart
		shade *= 1.0 - 0.85 * hsSoaked * (1.0 - smoothstep(0.2, 0.65, clamp(vHsK.z, 0.0, 1.0))) * (1.0 - vHsF);
	#else
	vec3 shade = material.diffuseColor * (1.0 + (0.5 * r + 0.6 * lockR) * vary) * mix(vec3(1.0), vec3(1.12, 0.98, 0.84), (vHsR.y - 0.35) * vary * 1.4 * apart);
	shade *= mix(0.6, 1.0, smoothstep(0.0, 0.6, along)) * mix(0.92, 1.3, along); // dark at the roots, bleached at the tips
	shade = pow(max(shade, vec3(1e-4)), vec3(1.0 + 0.15 * hrWet)) * (1.0 - 0.52 * hrWet);
	#endif
	if (hrWet > 0.0) shade = mix(shade, vec3(dot(shade, vec3(0.3, 0.59, 0.11))), 0.45 * hsDamp * hrWet) * (1.0 - hsDamp * hrWet); // water takes light and colour
	#if defined( TP_HAIR_COUNT ) && ! defined( HS_DRY )
	// (yellow blond goes further, to honey: it was khaki. Not copper, which is redder, nor grey and white)
	float yellow = material.diffuseColor.g / max(material.diffuseColor.r, 1e-3), honey = smoothstep(0.42, 0.6, yellow) * (1.0 - smoothstep(0.85, 1.05, yellow)) * (1.0 - smoothstep(0.5, 0.8, material.diffuseColor.b / max(material.diffuseColor.g, 1e-3)));
	#ifdef HS_PHONE_WET
	const vec3 toHoney = vec3(0.69, 0.486, 0.519); // (its olive was the strongest)
	#else
	const vec3 toHoney = vec3(0.67, 0.5, 0.509);
	#endif
	if (hrWet > 0.0) shade *= mix(vec3(1.0), mix(vec3(0.63, 0.53, 0.49), toHoney, honey), hrWet * hsCurls * smoothstep(0.12, 0.4, dot(material.diffuseColor, vec3(0.3, 0.59, 0.11)))); // the grey in it made soaked blond curls olive, and as light as dry ones
	#endif
	// wet skin is darker too. Dry, on dark hair, that skin is in the shade of the hair round it: in its own colour the thin ones were light threads on dark roots
	vec3 under1 = hsSkin * (1.0 - 0.22 * hrWet);
	const vec3 lum1 = vec3(0.3, 0.59, 0.11);
	under1 = mix(under1, material.diffuseColor, 0.85 * (1.0 - hrWet) * (1.0 - smoothstep(0.15, 0.5, dot(material.diffuseColor, lum1) / max(dot(hsSkin, lum1), 1e-3))));
#if defined( TP_HAIR_COUNT ) && ! defined( HS_PLAIN ) && ! defined( HS_APART )
	// (a hair under a pixel wide has less of either: its own quirks were light specks at the nape)
	// a computer: roots and what lies under other hair are darker, and no two hairs are quite alike, or dry hair is one flat sheet
	shade *= mix(1.0, mix(mix(0.82, 0.72, own), mix(0.98, 1.05, own), smoothstep(0.3, 0.85, vHsK.z)) * mix(0.82, 1.0, smoothstep(0.0, 0.25, along)) * mix(1.0, 0.88 + 0.24 * fract(vHsR.x * 37.7 + vHsR.z * 11.3), own), 1.0 - hrWet);
#endif
	shade = mix(shade, under1, vHsF);
#if defined( TP_HAIR_COUNT ) && ! defined( HS_PHONE_WET ) && ! defined( HS_DRY )
	if (hrWet > 0.0) shade *= 1.0 + 0.42 * hrWet * hsGrain();
#endif
	material.diffuseColor = shade;
	material.diffuseContribution = shade;
#ifdef HS_FRINGE
	diffuseColor.a *= vHsC * (1.0 - 0.6 * hsSoaked) * (1.0 - abs(clamp(vHsK.y, -1.0, 1.0))); // soft across too: with a hard side a thin hair on skin was a stair of whole samples
#endif
	hrShift = hrA.z + (0.11 * r + 0.05 * lockR) * vary;
	hrWide = max(hrA.y * (1.0 - 0.4 * hrWet), mix(0.16, 0.05, own));
	float quirk = 1.0 + 0.4 * vary * (vHsR.z * 2.0 - 1.0);
	hrGloss = 1.5 * hrA.x * quirk * (1.0 + 0.45 * hrWet) + 0.2 * hrWet;
	hrGloss *= mix(1.0, smoothstep(0.0, 0.3, along), 0.7 * hrWet); // no glitter where soaked locks set in
#if defined( TP_HAIR_COUNT ) && ! defined( HS_PLAIN ) && ! defined( HS_APART )
	hrWide *= 1.0 + 0.5 * (1.0 - hrWet); // dry, the band is wider and runs out softly (hsEased)
	hrGloss *= mix(0.7 / quirk, 1.0, max(own, hrWet)); // thin ones shine alike, and less
	hrGloss *= 1.0 + 1.5 * (1.0 - hrWet); // (0.75 while the band was narrow: at 0.95 the wide one was dull)
#endif
	// soaked, thin glints on single hairs, not a white sheet
	#ifdef TP_HAIR_COUNT
		// the water's shine is the lock's (hsLine), a hair keeps next to none: on all of them white shine is grey hair
		hrGloss *= mix(1.0, 0.08, smoothstep(0.0, 0.5, hrWet)); // gone before the hair is half wet, or it turned grey on its way from brown to dark
		hrWide *= 1.0 + 0.6 * hrWet; // a wide soft line is calmer as it moves
	#else
	hrGloss *= mix(1.0, 0.2 + 1.7 * vHsR.z * vHsR.z * vHsR.z, 0.85 * hrWet);
	#endif
	// the shine breaks up lock by lock
	hrGloss *= 0.75 + 0.3 * sin(lockR * 37.0 + along * 3.0 * (1.0 - hrWet)) * (1.0 - 0.5 * hrWet);
	// how much of the light gets down to it, past the hair above
	hrOpen = mix(mix(0.13, 1.0, pow(clamp(vHsK.z, 0.0, 1.0), 1.6)), 1.0, vHsF);
	// soaked, a hair that stands for the skin under it has no shine of its own: it showed as pale streaks at the hairline
	#ifdef TP_HAIR_COUNT
		hrOpen = 1.0; // the count says it, light by light
		// what one hair lets on to the next, by its colour (Chiang 2016's fit, one mean crossing)
		vec3 s = log(clamp(mix(shade, vec3(dot(shade, vec3(0.3, 0.59, 0.11))), 0.4), 0.004, 0.99)) / 5.888;
		hsPass = 0.95 * exp(-1.57 * s * s);
	#endif
	hrGloss *= mix((1.0 - vHsF) * (1.0 - vHsF), 1.0 - smoothstep(0.0, 0.25, vHsF), hrWet);
	material.roughness = clamp(sqrt(hrWide), 0.15, 1.0);
}
#include <lights_fragment_begin>
`;

const COUNT_HEAD = /* glsl */ `
#define TP_HAIR_COUNT
uniform mat3 hsCountTurn; // the world to the grid's axes
uniform float hsGrey;
uniform vec4 hsLight[2]; // the way to the two strongest lights, along the grid's axes; is there one
centroid varying vec4 vHsUp; // hairs on the way out along +x +y +z, and to the first light
centroid varying vec4 vHsDown;
vec3 hsPass = vec3(0.8);
uniform float hsSunny; // on a phone wet hair has one line of shine, never two: under 1 the sky's, over 1 the sun's (sunnyAt)
uniform vec4 hsRound; // the ball that holds the hair
#ifndef HS_DRY
centroid varying vec4 vHsL; // across its lock, how much of the line it takes, half its lock in pixels, over 1: it carries the line (hsCarry)
centroid varying float vHsSky; // how much of the sky it mirrors
#endif
// a colour with that many times its pigment. THE place where hair gets darker or lighter: no factors on the colour elsewhere
vec3 hsPigment(vec3 colour, float much) {
	vec3 c = clamp(colour, 0.004, 0.99);
	// part of it is grey: with the colour's own pigment alone, soaked blond turns orange
	float more = sqrt(clamp(much, 0.2, 64.0)) - 1.0;
	return c * mix(pow(c, vec3(more)), vec3(pow(dot(c, vec3(0.3, 0.59, 0.11)), more)), 0.65);
}
// what gets past that many hairs. They hang in locks with gaps between, so it falls off slowly, not as through an even fog
vec3 hsGaps(vec3 hits) {
	float even = mix(0.7, 0.3, hrWet);
	return pow(1.0 + even * hits, vec3(-1.0 / even));
}
float hsMix(vec3 g) {
	return dot(g * g, mix(vHsDown.xyz, vHsUp.xyz, step(0.0, g)));
}
// the grid is coarse: which hair lies over which in the coat is the hair's own to know (vHsK.z)
float hsOwn(float hits) {
	// soaked hair hangs together in locks: the same number of hairs leaves wide gaps
	return (hits * (1.0 - 0.55 * hrWet) + mix(mix(3.0, 7.0, hsPass.g), 2.0, hrWet) * clamp(0.75 - vHsK.z, 0.0, 1.0)) * (1.0 - vHsF);
}
// hairs from here toward d (in the eye's space)
float hsHits(vec3 d) {
	return hsOwn(hsMix(hsCountTurn * (d * mat3(viewMatrix))));
}
// the same toward the side a hair faces: asked for three times, worked out once
float hsFaceKept = -1.0;
float hsFace(vec3 n) {
	if (hsFaceKept < 0.0) hsFaceKept = hsHits(n);
	return hsFaceKept;
}
// the same toward a light: the two strongest have a count of their own, which is right at a slant too
float hsTowardAll(vec3 d) {
	vec3 g = hsCountTurn * (d * mat3(viewMatrix));
	float hits = mix(hsMix(g), vHsDown.w, hsLight[1].w * smoothstep(0.9, 0.98, dot(g, hsLight[1].xyz)));
	return mix(hits, vHsUp.w, hsLight[0].w * smoothstep(0.9, 0.98, dot(g, hsLight[0].xyz)));
}
float hsToward(vec3 d) {
	return hsOwn(hsTowardAll(d));
}
// Water makes one round thing of a lock, and it mirrors a light in ONE line from its root to its tip. Nothing here is a hair's own (no
// chance, no depth in the coat, no tilt): hairs side by side would disagree and cut the line into dashes. to = toward the light
// the way out of the head here, the same for all hairs at a place
vec3 hsAway = vec3(0.0, 1.0, 0.0);
// and out of the lock, taken as one round rope along T
vec3 hsRope(vec3 T) {
	vec3 o = hsAway;
	o -= T * dot(o, T);
	o /= max(length(o), 1e-4);
	float x = clamp(vHsL.x, -1.0, 1.0); // on a sliver of a hair it is read past its edge: a root of less than nothing is a black dot
	return o * sqrt(1.0 - x * x) + cross(T, o) * x;
}
// hsThread 2 = short hair that stands or falls in spikes, 3 = a crop: its locks are thin and dark, they need more of the sky
// What no light changes of it is worked out once and kept: how much of the line there is here, and how narrow it is. Under 0 = not yet
vec3 hsRound1 = vec3(0.0); // hsRope
float hsShare = -1.0;
float hsLower = 0.0;
float hsNarrow = 1.0;
// The one wide hair that carries a wet curl is many hairs side by side: -1 in a groove, 1 on a strand, 0 where it is too thin in the picture to show them
float hsGrain() {
	float broad = hsThread > 1.5 || vHsL.w <= 1.0 ? 0.0 : 1.0 - hsGlint;
	if (broad <= 0.0) return 0.0;
	float seed = 6.2832 * vHsR.y, y = clamp(vHsK.y, -1.0, 1.0);
	y += 0.16 * sin(4.0 * y + 7.0 * seed) + 0.1 * sin(vHsK.x * 9.0 + 3.0 * seed); // no two as wide
	// each comes up and goes under on its way
	return broad * smoothstep(5.0, 11.0, 0.8 * vHsL.z) * (0.6 * sin(y * 13.0 + 5.0 * seed) * (0.65 + 0.35 * sin(vHsK.x * 17.0 + 5.0 * y + seed)) + 0.4 * sin(y * 7.3 + 11.0 * seed + 6.0 * vHsK.x));
}
void hsLock() {
	float along = vHsK.x;
	hsLower = smoothstep(0.08, 0.4, along) * (0.3 + 0.7 * fract(vHsR.y * 53.7));
	// never thinner than four pixels and two hairs: 1.4 R^2 is that on a lock of R times half of it. Thinner, each hair cut a dot out of it, and it sparkled
	float wide = vHsL.z / (vHsL.w > 1.0 && hsThread > 0.5 ? 2.0 : max(2.0, 1.2 * vHsK.w)), most = max(30.0, 1.4 * wide * wide), thin = min(800.0, most) * (1.0 - 0.7 * hsSoaked * (1.0 - 0.6 * hsGlint)), close = smoothstep(30.0, 500.0, thin);
	float ends = smoothstep(0.02, 0.35, along) * (1.0 - smoothstep(0.55, 0.98, along)); // it runs out to a point at both ends: fading at its full width it ended square. At its thinnest it only gets fainter
	// thin glints on many locks (hsGlint); a short cut has one to a lock.
	float many = hsThread > 1.5 ? 0.0 : hsGlint, broad = hsThread > 1.5 ? 0.0 : 1.0 - hsGlint; // broad: one wide shine all along a lock
	if (vHsL.w > 1.0) { // the hair that carries it, soft at its sides
		// the sky lights it from above: strong round the crown, faint lower down, or strands beside a face are pale cords
		// a narrow core in a faint soft sheen, no two locks alike in width, length and strength: all the same they were drawn wire
		vec3 luck = fract(vHsR.y * vec3(7.13, 13.7, 29.3));
		float y = clamp(vHsK.y, -1.0, 1.0), strip = hsThread > 0.5 ? max(2.0, vHsK.w) : clamp(0.36 * (1.0 + 1.2 * broad) * vHsL.z, 2.5, 7.0 + 9.0 * broad), core = y * strip / clamp(strip * mix(0.25, 0.5, luck.y) * (1.0 - 0.4 * hsGlint), 1.6 + 0.4 * (1.0 - hsGlint), 3.2 + 4.0 * broad), soft = 1.0 - y * y;
		ends = smoothstep(0.02, mix(0.2, 0.5, luck.z), along) * (1.0 - smoothstep(mix(0.4, 0.75, luck.y), mix(0.8, 1.0, luck.z), along));
		// a few short glints on each lock, each its own strength, pointed at both ends
		float run = along * (13.0 + 11.0 * luck.z) * (hsThread > 0.5 && hsThread < 2.5 ? 1.8 : 1.0) + 6.2832 * luck.x, bump = 0.5 + 0.5 * sin(run + 1.2 * sin(run * 0.43 + 6.2832 * luck.y));
		core /= mix(1.0, 0.2 + 0.8 * bump, hsClump); // a clump's line runs out to a point: at its full width it ended as a block
		core /= hsThread > 2.5 ? mix(1.0, 0.35 + 0.65 * bump, hsGlint) : mix(1.0, 0.15 + 0.85 * bump, many);
		ends = mix(ends, smoothstep(0.02, 0.15, along) * (1.0 - smoothstep(0.8, 1.0, along)), max(many, broad)); // down to the tips
		hsShare = (1.0 + 0.4 * hsCurls * many) * (1.0 - broad * (0.7 - 0.12 * sin(run * 0.23 + 6.2832 * luck.z))) * hrWet * max(0.0, vHsL.y) * (vHsL.w - 1.0) * mix(mix(0.2 + 0.4 * broad, 1.0, luck.x * luck.x), hsThread > 2.5 ? (0.36 + 2.64 * luck.x * luck.x) * bump * bump * (0.6 + 0.4 * sin(run * 0.31 + 9.0 * luck.y)) : hsThread > 1.5 ? (0.168 + 3.36 * luck.x * luck.x) * exp(-pow((along - mix(0.15, 0.6, luck.y)) / mix(0.12, 0.38, luck.z), 2.0)) : (0.5 + 2.0 * luck.x * luck.x) * bump * bump * (0.6 + 0.4 * sin(run * 0.31 + 9.0 * luck.y)), hsGlint) * mix(0.1 + 0.3 * many, 0.75, close) * ends * mix(0.25 + (hsThread > 0.5 ? 1.1 : 0.7) * many, 1.2, smoothstep(-0.25, 0.55, dot(hsAway, viewMatrix[1].xyz))) * dot(hsThread > 0.5 ? vec2(mix(0.55, 1.0, close), mix(0.5, 0.2, close)) : vec2(1.0, 0.2 - 0.14 * hsGlint), vec2(exp(-2.0 * core * core), soft * soft)) * (1.0 - vHsF);
		// soaked blond hair was matt: one lock in four has narrow bright streaks, broken on their way
		// (not on a hair thinner than 3 pixels, which was a white wire, and it comes and goes slowly at both ends)
		float bright = fract(vHsR.y * 17.9) > 0.72 ? hsPale * smoothstep(3.0, 6.0, vHsK.w) * smoothstep(0.02, 0.25, along) * (1.0 - smoothstep(0.6, 0.95, along)) : 0.0;
#ifdef HS_PHONE_WET
		hsShare *= 1.0 + 9.0 * bright * bump * bump; // (worked out at the corners only, it needs more)
#else
		hsShare *= 1.0 + 5.0 * bright * bump * bump;
#endif
		if (hsClump > 0.0) {
			float tip = fract(vHsR.y * 41.3), low = tip > 0.55 ? 1.0 : 0.0, stop1 = mix(0.42, 0.8, tip / 0.55), slow = 0.5 + 0.5 * sin(along * (5.0 + 5.0 * luck.z) + 6.2832 * luck.x);
			float way = smoothstep(0.02, 0.2, along) * mix(1.0 - smoothstep(stop1 - 0.2, stop1 + 0.06, along), mix(1.0, 1.3, smoothstep(0.4, 0.7, along)) * (1.0 - smoothstep(0.86, 1.0, along)), low);
			float fine1 = y * vHsK.w / 2.4, ribbon = 0.75 * soft * soft + (luck.x > 0.66 ? 0.7 * slow * exp(-2.0 * fine1 * fine1) : 0.0);
			hsShare = mix(hsShare, 0.5 * hrWet * max(0.0, vHsL.y) * (vHsL.w - 1.0) * way * (0.45 + 0.55 * slow) * (0.4 + 0.6 * luck.y) * smoothstep(1.0, 2.2, vHsK.w) * ribbon * (1.0 - vHsF), hsClump);
		} // a heavy clump has one bright broken line
		hsNarrow = 12.0 - 7.0 * many + 4.0 * bright; // (much narrower, it was lost)
#ifndef HS_PHONE_WET
		float grain = hsGrain() * (1.0 - 0.75 * hsClump); // (on a clump's narrow line the strands were a row of dots)
		hsShare *= grain < 0.0 ? 1.0 + 0.85 * grain : 1.0 + 9.0 * grain * grain * grain; // its shine is in streaks, on the strands
#endif
	} else {
		// (every hair takes the rest alike, the wide ones of the bed too: left out, or each by its own share, they cut it into chips)
		// (soaked through, a clump is a thick rope: its shine is a broad band in the hair's own colour, not a thread. Less of it on a crop, or dark hair is grey)
		hsShare = vHsL.w * (1.0 + mix(5.0, 1.2, clamp(hsThread - 2.0, 0.0, 1.0)) * hsSoaked * mix(1.0, hsBand, hsGlint)) * mix(1.0, 0.5 + hsBand * 0.7, hsGlint) * hrWet * max(0.0, vHsL.y) * mix(0.48, 0.7, close) * mix(ends, sqrt(ends), close) * (1.0 - vHsF) * sqrt(thin / 150.0);
		hsShare *= 1.0 - hsClump * mix(1.0, 0.1, smoothstep(1.0, 2.5, vHsK.w)) * (1.0 - max(0.9 * smoothstep(0.5, 0.9, dot(hsAway, viewMatrix[1].xyz)), 1.0 * smoothstep(0.3, 0.6, along))); // (the rest keeps quiet, or it is one pale sheet; a hair under two pixels has none, there it was specks)
		hsNarrow = min(most, thin / max(ends * ends, 0.04));
	}
}
float hsLine(vec3 to, vec3 V, vec3 T) {
	if (hsShare < 0.0) hsLock();
	float lit = 0.0; // one way out: Direct3D warns of a function that returns from inside an if
	if (hsShare > 0.0) { // none on the short fine hairs, at both ends of a lock, on the skin
		vec3 h = normalize(to + V);
		float s = dot(h, T), faces = dot(hsRound1, normalize(h - T * s));
		if (faces > 0.0) lit = hsShare * pow(min(faces, 1.0), hsNarrow) * exp(-1.2 * s * s);
	}
	return lit;
}
`;
/** the count alone, white = no hair in the way (tests, judging a round) */
const GREY = /* glsl */ `
#if defined( TP_HAIR_COUNT ) && NUM_DIR_LIGHTS + NUM_SUN_LIGHTS > 0
	if (hsGrey > 0.5) {
		#if NUM_SUN_LIGHTS > 0
			vec3 hsTo = sunLights[0].direction;
		#else
			vec3 hsTo = directionalLights[0].direction;
		#endif
		gl_FragColor = vec4(vec3(hsGrey > 1.5 ? exp(-0.3 * hsToward(hsTo)) : exp(-0.3 * hsHits(normal))), 1.0);
	}
#endif
#include <dithering_fragment>
`;

/** the soft edge lies over other hair and blends: what is under it says it @param {string} source @param {boolean} [fringe] */
const marked = (source, fringe) => (fringe ? source : 'uniform float hsMark;\n' + source.replace('#include <dithering_fragment>', '#include <dithering_fragment>\n	gl_FragColor.a *= hsMark;'));

/** @param {string} source @param {{ counted?: boolean, fringe?: boolean, dry?: boolean, plain?: boolean }} [has] plain: wet hair with one line of shine, the sun's or without a sun the sky's; dry: no water anywhere; fringe: the soft hairs drawn over the coat (hairFringe.js); counted: it knows how much hair is in the way (long hair; a coat of fur does not) */
export function strandFragment(source, { counted = false, fringe = false, dry = false, plain = false } = {}) {
	if (counted) source = marked(source.replace('#include <dithering_fragment>', () => GREY), fringe);
	return (fringe ? '#define HS_FRINGE\n' : '') + (dry ? '#define HS_DRY\n' : '') + (plain ? '#define HS_PLAIN\n' : '') + HEAD + (dry ? waterless(STRAND_HEAD) : STRAND_HEAD) + (counted ? COUNT_HEAD + HAND_VARY : '') + source.replace('#include <lights_physical_pars_fragment>', () => PARS).replace('#include <lights_fragment_begin>', () => (counted ? HAND_BODY : '') + STRAND_BODY);
}

/** One hair: a ribbon turned to the eye along a blend of three guides. `hsTex` holds one guide a row: its points in the
 * world, then the three columns that turn mesh space to world there. */
/** Where the head is, for what the shaders add to a hair after its guides were kept out of it (strandsCore.js skullOf) */
export const SKULL = /* glsl */ `
uniform highp sampler3D hsSkull; // the way out of the head (in its own axes), how far off its skin (in them)
uniform mat4 hsSkullAt; // the world to its place in there
uniform mat3 hsSkullTurn; // its ways out to the world's
uniform float hsUneven; // how unlike the curls of two locks are: dry, 0 up to a curl of 0.75
uniform float hsCurls; // 0 = its straight cut, 1 = a head of curls
uniform vec4 hsSkullWide; // how big it is, in the head's own axes, and how much the hair minds it: 0 = not at all (a bob as it comes)
// tight curls of one wave length swung in step, and side by side they drew a grid. A lock has its own
float hsOwnTurns(float lock) { return 1.0 + hsUneven * (fract(lock * 11.37 + 0.31) - 0.5); }
// the way out of the head here and how far off its skin it is, both in the world. Where it is further than 'far' nobody needs to know how far, and most of long hair is: no look at the texture there
vec4 hsOff(vec3 p, vec3 up, float far) {
	vec3 q = (hsSkullAt * vec4(p, 1.0)).xyz, in1 = clamp(q, 0.0, 1.0), past = (q - in1) * hsSkullWide.xyz;
	if (dot(past, past) > far * far * dot(hsSkullTurn[1], hsSkullTurn[1])) return vec4(up, 2.0 * far);
	vec4 s = textureLod(hsSkull, in1, 0.0);
	vec3 way = hsSkullTurn * normalize(s.xyz + vec3(1e-6));
	float size = length(way);
	return vec4(way / size, (s.w + length(past)) / size); // (past the grid it only gets further off)
}
// A wave where a hair lies on the head: 'most' = as wide as it swings. On the skin it lies nearly flat, and it opens as the hair leaves the head, within its own width
// or a centimetre or two. By how far off the skin it is and by nothing else: a nape's hair hangs free soon, a crown's does not
float hsOpen(vec4 skin, float most, float tall) {
	return mix(1.0, mix(0.3, 1.0, smoothstep(0.0, 1.0, (skin.w - 0.006 * tall) / max(min(1.2 * most, 0.05 * tall), 1e-6))), hsSkullWide.w);
}
// 'open' goes for its way in and out. Along the skin a wave keeps its width ('side' = 1), and a soaked one, narrower all over,
// gets some of it back there: seen from the front, wet curls hung straight from the temple to the cheek
vec3 hsLies(vec4 skin, vec3 wave, float open, float side) {
	if (open >= 1.0) return wave;
	vec3 out1 = skin.xyz * dot(wave, skin.xyz);
	return (wave - out1) * mix(side, 1.0, open) + out1 * open;
}
// and what still swings into the head slides over it, each hair in its own layer ('high' 0..1). A hair that lay lower before it swung stays there, but never under the skin
vec3 hsOver(vec4 skin, vec3 swing, float most, float high, float tall) {
	float low = clamp(skin.w, 0.003 * tall, (0.006 + 0.014 * high) * tall), into = low - skin.w - dot(swing, skin.xyz), soft = min(0.3 * most, 0.012 * tall);
	return skin.xyz * hsSkullWide.w * 0.5 * (into + sqrt(into * into + soft * soft));
}
`;

const STRAND_VERTEX = SKULL + /* glsl */ `
// what a crop alone has (strandVertex's sleek): left out of the text of every other cut, one more factor of 1 already changed how that is rounded
#ifdef HS_SLEEK
#define HS_S(x) x
#else
#define HS_S(x)
#endif
#if defined( HS_SLEEK ) || defined( HS_APART )
uniform vec4 hsBelow; // (one line for both: a second is left out, even if this one is not compiled)
#endif
attribute vec4 aRoot; // place, how far it falls short of its lock's length
attribute vec3 aOut;
attribute vec4 aLock; // the way to the middle of its lock, how well it follows it
attribute vec4 aGuide; // three guides, is the root on the crown (strandsCore.js crownAt)
attribute vec3 aBlend;
attribute vec4 aRand;
#ifdef HS_FEW
#define HS_LAID aRoot.w > 0.0
#define HS_BED mix(0.9, 3.0, hsWet) // how wide the hairs of the lowest layer are: dry, a phone's few and wide ones were flat blades with steps of shadow on them
#elif defined( HS_APART )
#define HS_BED mix(3.0, mix(1.4, 3.0, hsWet), hsFine.z) // (fine, with twice the hairs, they still close the scalp; at 3 they were the ribbons one saw)
#else
#define HS_BED 3.0
#endif
#ifndef HS_FEW
#define HS_LAID false
#endif
#if defined( HS_APART ) && !defined( HS_FEW )
#define HS_BESIDE mix(0.85, 0.5, (1.0 - hsFine.z) * (1.0 - smoothstep(0.0, 0.1, hsWet))) // few as they are at first, a front lock has some of the lowest layer behind it too, or skin shows through as a slit
#else
#define HS_BESIDE 0.85
#endif
#ifdef HS_APART
attribute float aCorner; // the how manieth corner this is
#define HS_PLACE
#endif
#ifdef HS_PLACE
attribute float aPlace; // its place among all hairs: soaked, not all of them are sent (hairStrands.js)
#endif
#ifdef HS_FRINGE
// the same hair again, a piece of it, as thin as it is: the piece's first link and which of the thin hairs it is ride in aGuide (hairFringe.js)
#define hsGuide vec4(aGuide.x, mod(aGuide.yz, 512.0), aGuide.w)
uniform float hsMany;
float hsC;
float hsHash(float x) {
	return fract(sin(x * 78.233 + aRand.x * 12.9898 + aRand.z * 37.719) * 43758.5453);
}
#else
#define hsGuide aGuide
#endif
uniform float hsTips; // (under 0: dry too) soaked, 1 = the fringe draws all of a hairline's hairs, 2 = and the ends of the others (short hair); the coat leaves them out
uniform float hsSoft; // 1 = the fringe draws the loose and the fine hairs, 2 = and the last of every tip (spikes, curls)
uniform sampler2D hsTex;
uniform vec4 hsForm; // width, volume, curl radius, turns
uniform vec4 hsView; // pixels per unit at 1 m (under 0: at every distance, for a shadow), links, strands, lock pull
uniform float hsNape; // how many hairs are stubble
uniform float hsTall; // the head, in metres
#ifndef HS_ROUND
uniform vec4 hsRound; // (its shadow is drawn without the counting, which has this one)
#endif
uniform vec3 hsFace; // where the face looks, in the world
uniform float hsSplit; // hsSoaked on a bob, else 0: on the skull it lies as flat as ever, from half way down it is a few thick clumps with the neck between them
uniform float hsClump; // soaked long hair on a computer: a few heavy clumps, each its own depth and length
uniform float hsGlint;
uniform float hsBand;
uniform float hsDamp;
uniform float hsPale; // how light its hair is, for curls: soaked, light hair is told wet by its shine
uniform vec3 hsAhead;
uniform vec3 hsUpward;
uniform float hsSoaked; // times hsWet: 0 = tidy, 1 = soaked through: the same locks, but thicker clumps that stand apart
uniform float hsLockWide; // half a lock, where it grows
uniform vec4 hsCut; // how much of a hair's end thins out, the shortest of a lock, how its corners crowd to the root, how its waves widen to its end
uniform float hsWet;
uniform float hsThread; // 1 = a soaked lock's shine is a smooth thread (crop, spikes, long), 0 = as a bob and curls have it
vec3 hsP, hsT, hsN;
#define HS_OUTER 0.62 // hairFringe.js OUTER
int hsAtRow; // which of its guide's places this corner is at
float hsLong; // how much of the line a hair takes: on a short lock the line is a dash
float hsX; // where a hair lies across its lock
float hsLockPx; // half its lock, in pixels
uniform float hsFalls; // 1 = long hair on a computer: each lock is lit from its own height, or they all end in shade at one
#ifdef HS_SEEN
const float hsNearer = 0.15; // how far a clump's line comes forward, times the head's height: not in its shadow
#else
const float hsNearer = 0.0;
#endif
float hsCarry; // soaked: 2 = the one hair that carries its lock's line of shine, 0.25 = what the others keep of it
vec4 hsK;
bool hsGone;
vec2 hsB; // how much of the second and third guide
vec3 hsCell(int k, float g) {
	return texelFetch(hsTex, ivec2(k, int(g + 0.5)), 0).xyz;
}
vec3 hsPoint(int k) {
	return hsCell(k, hsGuide.x) * (1.0 - hsB.x - hsB.y) + hsCell(k, hsGuide.y) * hsB.x + hsCell(k, hsGuide.z) * hsB.y;
}
// all that the SHAPES change in brightness, as a share of the light that gets down to a hair: it is dark down between spikes
float hsShapeShade(float t, float firm) {
	return mix(1.0, mix(0.22, 1.15, smoothstep(0.0, 0.65, t)), firm);
}
// on which side of the shoulder or whatever else it lies on a guide falls: -1 behind it, 1 in front, 0 on nothing (strandsCore.js sidesOf)
float hsSide(float g, int last) {
	return texelFetch(hsTex, ivec2(last + 2, int(g + 0.5)), 0).w;
}
// two guides that part (one falls left of the face, one right) share no hair: it would hang through the head, or through a shoulder
// the angle from a to b seen from above, never a long way round
float hsTurnTo(vec2 a, vec2 b) { return clamp(atan(a.x * b.y - a.y * b.x, dot(a, b)), -0.5, 0.5); }
float hsTogether(float g, int last, float far) {
	float root = length(hsCell(0, g) - hsCell(0, hsGuide.x)), size = length(hsCell(1, hsGuide.x) - hsCell(0, hsGuide.x)) * pow(float(last), hsCut.z);
	float apart = smoothstep(1.4 * far, 2.4 * far, length(hsCell(last, g) - hsCell(last, hsGuide.x)) / (root + 0.06 * size));
	return (1.0 - apart) * (1.0 - smoothstep(0.0, 0.5, -hsSide(g, last) * hsSide(hsGuide.x, last)));
}
// The way from a hair's root to its corner k. It is its guides' way, but they grow elsewhere on a round head: taken over as it is, a hair
// nearer the top would start down into the scalp and come out again further on. So near its root it turns with the scalp.
vec3 hsAxis; // from which way is out at the guides to which way is out here
float hsNear; // how far off they are
vec3 hsWay(int k, vec3 start) {
	vec3 v = hsPoint(k) - start, c = cross(hsAxis, v);
	return v + (c + cross(hsAxis, c) * 0.5) * (1.0 - smoothstep(1.0, 8.0, length(v) / hsNear));
}
vec3 hsOut(float g) {
	int i = int(g + 0.5);
	return vec3(texelFetch(hsTex, ivec2(0, i), 0).w, texelFetch(hsTex, ivec2(1, i), 0).w, texelFetch(hsTex, ivec2(2, i), 0).w);
}
#ifdef HS_MORE
uniform vec2 hsMore; // a phone's long hair (hairStrands.js WAVY): this many hairs are there dry, and how much of the others the water has brought
#endif
#ifdef HS_APART
uniform float hsTight; // how far waves are thinned out as curls are, soaked (FEWER)
uniform vec2 hsPiece; // corners in a piece, less one, and how many places apart (under 0: all its corners, not only those a dry head keeps)
uniform vec3 hsFine; // which share of its hairs a phone draws, how softly that ends, how fine they are
// a phone's hairs have few corners. A guide has a place between every two of them, and every other hair takes that one: beside each other they never bend on one line
float hsApart(float row) { return row > 0.5 && row < hsView.y - 0.5 && fract(aRand.y * 7.7 + aRand.w * 3.1) < (hsForm.z > 0.03 * hsTall && aBlend.z < 0.98 ? 0.5 * max(hsFine.z, hsWet) : 0.5) ? 1.0 : 0.0; } // (few and wide, the dry curls beside a face crossed like a net by it)
#define HS_SECOND 4
#else
#define HS_SECOND 2
#endif
void hsStrand() {
#ifdef HS_MORE
	// soaked it has fewer corners: hair by hair some of them go onto the one before, and once all have, they are not sent
	float hsRow = fract(aRand.x * 17.3 + aRand.z * 9.1) < hsMore.y * 1.01 ? position.z : position.y;
	float piece2 = fract(aPlace) * 8.0; // soaked curls beside a face are sent in two halves (hairStrands.js clumped), each with all the corners this hair has
	if (piece2 > 0.5 && hsPiece.y < 0.0) hsRow = floor((floor(piece2 - 0.5) * hsView.y + hsRow) * 0.5 + 0.5);
	else hsRow -= hsApart(hsRow);
#else
#ifdef HS_APART
	float hsRow = position.y - hsApart(position.y);
	// a fine head's hairs that make its outline are sent in pieces, and bend at every place
	// (from the fourth eighth on it is one in four pieces: a curl beside a face, from near)
	float piece1 = fract(aPlace) * 8.0, apart1 = piece1 > 3.5 ? 1.0 : abs(hsPiece.y);
	if (piece1 > 0.5) {
		hsRow = floor(min((floor(piece1 > 3.5 ? piece1 - 3.5 : piece1 - 0.5) * hsPiece.x + (hsPiece.y < 0.0 ? position.y * 0.5 : aCorner)) * apart1, hsView.y) + 0.5);
		if (apart1 > 1.5) hsRow -= hsApart(hsRow);
		// (what four pieces have to spare goes to the root: there it bends between its places as well, or it has a corner on the bare skin)
		if (piece1 > 3.5) {
			float at4 = floor(piece1 - 3.5) * hsPiece.x + aCorner, spare4 = max(4.0 * hsPiece.x - hsView.y, 0.0);
			hsRow = min(max(0.5 * at4, at4 - spare4), hsView.y);
		}
	}
#else
#define hsRow position.y
#endif
#endif
	int last = int(hsView.y + 0.5), k = int(hsRow + 0.25), g0 = int(hsGuide.x + 0.5);
	float t = pow(hsRow / hsView.y, hsCut.z);
#ifdef HS_FRINGE
	float piece = floor(aGuide.y / 512.0), slot = floor(aGuide.z / 512.0);
	if (aBlend.z < -0.5) t = position.z; // a fine hair is one piece
	else {
		k = min(k + int(piece + 0.5), last);
		t = pow(float(k) / hsView.y, hsCut.z);
	}
#endif
	hsAtRow = k;
	// the short fine hairs of a hairline and a parting: stiff, their own way in aLock, no guide to follow
	bool fine = aBlend.z < -0.5;
	float edge = fine ? 0.0 : min(1.0, aBlend.z), atLine = max(0.0, aBlend.z - 1.0); // over 1: how near a parting
	float across = aRand.w < 0.3 && edge > 0.85 ? 1.6 : 1.0; // (the bed reaches further: over a neck it closes the gap where the hair divides)
	hsB = fine ? vec2(0.0) : aBlend.xy * vec2(hsTogether(hsGuide.y, last, across), hsTogether(hsGuide.z, last, across));
	vec4 springs = texelFetch(hsTex, ivec2(last + 3, g0), 0); // and how far its curls are drawn out (hairSpring.js)
	mat3 M = mat3(texelFetch(hsTex, ivec2(last + 1, g0), 0).xyz, texelFetch(hsTex, ivec2(last + 2, g0), 0).xyz, springs.xyz);
	vec3 start = hsPoint(0);
	vec3 off = texelFetch(hsTex, ivec2(0, g0), 0).xyz + M * aRoot.xyz - start;
	vec3 lock = M * aLock.xyz;
	vec3 up = normalize(M * aOut);
#ifdef HS_SLEEK
	// over a dry crop's fade fewer and fewer of the long ones grow. Asked first: a hair that is not there costs nothing, and that pays for the rest
	float back1 = fine ? 0.0 : (1.0 - hsWet) * (1.0 - smoothstep(0.1, 0.5, dot(normalize(start - hsRound.xyz), hsFace))), from1 = dot(hsBelow.xyz, start) + hsBelow.w;
	bool none = fract(aRand.x * 29.3 + aRand.z * 11.9) < 0.6 * back1 * smoothstep(0.27, 0.47, from1);
#ifdef HS_FEW
	none = none || (fine && ((aRoot.w > 0.0 && (hsThread < 2.5 || fract(aRand.x * 41.3 + aRand.y * 3.7) >= hsFine.z || fract(aRand.y * 23.1 + aRand.z * 7.7) < 0.7 * smoothstep(0.3, 0.95, aGuide.w))) || smoothstep(0.3, 0.7, hsWet) > 0.02 + 0.9 * aRand.z)); // (a fine head's clipped sides are real hairs, come one by one and fewer down the neck) the nape's are painted on the skin; a hairline's lie half in it when soaked, and left dots
#endif
#ifndef HS_FRINGE
	none = none || (hsSoft > 0.5 && (fine || (aRand.x > 0.94 && hsWet <= 0.3))); // (those the soft edge draws, as below)
#endif
	if (none) {
		hsGone = true;
		hsP = start;
		hsT = hsN = up;
		hsK = vec4(0.0);
		return;
	}
#endif
#if defined( HS_APART ) && !defined( HS_SLEEK )
	// from near most hairs that grow on the far side of the head are never seen: asked before they are bent, they pay for the bends in front
	if (!fine && !isOrthographic && hsView.x > 0.0 && hsFine.z + hsWet == 0.0) {
		vec3 eye0 = cameraPosition - start;
		float far0 = length(eye0);
		if (fract(aRand.x * 29.3 + aRand.z * 11.9) < 0.92 * smoothstep(2.0, 3.0, hsForm.x * hsView.x / far0) * smoothstep(0.25, 0.5, -dot(normalize(start - hsRound.xyz), eye0 / far0))) {
			hsGone = true;
			hsP = start;
			hsT = hsN = up;
			hsK = vec4(0.0);
			return;
		}
	}
#endif
	float reach = length(hsPoint(min(1, last)) - start) * pow(hsView.y, hsCut.z);
	hsAxis = cross(normalize(hsOut(hsGuide.x) * (1.0 - hsB.x - hsB.y) + hsOut(hsGuide.y) * hsB.x + hsOut(hsGuide.z) * hsB.y), up);
	hsNear = min(length(off), 0.175 * hsTall) + 1e-5; // not all the way down, or it swings out in an arc
	// which way is sideways, one for the whole hair, by the plane it bends in. By the way out at its root alone it would be anything for a
	// hair that hangs straight down from the crown, and its curl would jump from corner to corner
	vec3 whole = normalize(hsPoint(last) - start + up * 1e-6), belly = hsPoint(last / 2) - start;
	belly -= whole * dot(belly, whole);
	vec3 aside = normalize(cross(whole, up + belly * (2.0 / (length(belly) + 0.03 * reach)) + vec3(1e-4, 2e-4, 0.0)));
	float spike = smoothstep(0.85, 0.95, hsView.w), fallen = spike * smoothstep(0.1, 0.6, hsWet), firm = spike - fallen, soak = hsWet * (1.0 - firm); // soaked, a spike is a lock like any other
	// a soaked cut that is combed back (only those have a clipped nape): its edge is not a cap's
	float swept = hsNape > 0.0 ? hsWet : 0.0;
	// a dry crop's clipped back: it lies on the skull and thins out down the nape. Standing, it was a band of fur over bare skin
	HS_S(float sleek = (1.0 - hsWet) * (fine ? max(min(1.0, 8.0 * aRoot.w), 0.85 - 0.85 * smoothstep(0.35, 0.6, dot(normalize(start - hsRound.xyz), hsFace))) : min(1.0, 2.0 * aRoot.w));) // (and the short ones at the temples)
	// a few hairs go their own way; a third are the bed: wide, dark, close to the head, so nothing shows through
	// Soaked, the hair in the middle of its lock (its way there is 0) carries the lock's one line of shine from root to tip, a little nearer to the
	// eye than the rest. Spread over all the hairs of a lock, the line was cut wherever a strip of the next lock lay over it
	bool first = !fine && dot(aLock.xyz, aLock.xyz) < 1e-12 && hsWet > 0.3;
	float carry = first ? smoothstep(0.3, 0.7, soak) : 0.0, carryAt = 0.0, curly = 0.0;
	bool loose = aRand.x > 0.94 && !first, bed = aRand.w < (edge > 0.85 ? 0.3 : 0.42) && edge > HS_BESIDE && !first;
	// how much of the locks' gathering a soaked hair takes part in: the bed only where its root is on the crown. Lower down it stays where
	// it hangs while the locks over it draw together, or a nape is bare
	// Soaked, a lock draws together where it hangs free. As long as it lies on the skull it stays broad and flat, or skin shows between it and
	// the next: from the crown that is most of a head's height, from the nape a little. A crop has nothing that hangs free: it keeps its locks
	float snug = hsWet * (1.0 - 0.6 * (hsSoaked - hsSplit + hsClump)) * smoothstep(0.45, 0.8, reach / hsTall) * (1.0 - smoothstep(0.2 + 0.6 * aGuide.w, 0.5 + 0.75 * aGuide.w, t * reach / hsTall)) * (1.0 - hsCurls); // (curls have hair behind them: spread out on the head, each hair was a dry wire of its own)
	// a soaked bob turns into its clumps from further up than its locks draw together: the turn keeps it as far from the head as it was. Drawing
	// together that far up pushed hair out to a corner at one side
	float held = hsWet * smoothstep(0.45, 0.8, reach / hsTall) * (1.0 - smoothstep(0.2 + 0.6 * aGuide.w * (1.0 - 0.7 * hsSplit), 0.5 + 0.75 * aGuide.w * (1.0 - 0.7 * hsSplit), t * reach / hsTall));
	// (and a nape's or a hairline's few short hairs do not run together, they would look like fishbones)
	// (the long ones at a temple do: apart from their lock they were wires over the cheek)
	float joins = hsThread < 1.5 ? hsWet * (1.0 - hsGlint) * smoothstep(0.55, 0.85, reach / hsTall) : 0.0;
	float thinned = mix(smoothstep(0.25, 1.0, edge), 1.0, max(joins, max(0.85 * fallen, swept * (1.0 - smoothstep(0.6, 1.0, aRoot.w))) * step(0.05, edge))), hsGather = (bed ? (hsThread > 2.5 ? 0.3 : max(aGuide.w, hsSplit)) : 1.0) * (1.0 - 0.9 * snug) * thinned;
	// soaked, the hairs of one guide run together into a point, some guides more than others
	float own = fract(hsGuide.x * 0.618 + 0.31), point = soak * mix(mix(0.5, 1.0, own), 1.0, max(fallen, 0.8 * hsSoaked)) * mix(0.2, 1.0, hsGather);
	// (at a forehead sooner and all the way: hairs that stay beside their lock stand off it like ribs)
	float hem = fine ? 0.0 : swept * (1.0 - smoothstep(0.7, 1.0, edge)) * (1.0 - smoothstep(0.6, 1.0, aRoot.w));
#ifdef HS_FEW
	// soaked, a phone's few corners made hard kinks of the hairs over a forehead, and a straight piece went under the skin and left its end floating there:
	// in front each is one smooth arc, through where it starts, its middle and its end. So it follows its guides the same way all along
	float brow = fine ? 0.0 : swept * smoothstep(0.0, 0.35, dot(normalize(start - hsRound.xyz), hsFace)), t2 = mix(t, 1.0, brow);
	hsB *= 1.0 - mix(point * smoothstep(0.15, 0.85, t2), smoothstep(0.0, 0.6, t2), 0.95 * hem);
#else
	hsB *= 1.0 - mix(point * smoothstep(0.15, 0.85, t), smoothstep(0.0, 0.6, t), 0.95 * hem);
#endif
	// a clipped hair is too short to bend: every small kink of its guide would show, so it goes straight to where it ends
	vec3 whole1 = hsWay(last, start);
	HS_S(whole1 -= up * max(0.0, dot(whole1, up)) * 0.55 * sleek;) // (the last long ones stood off the fade in spikes)
	float stubble = 1.0 - smoothstep(0.09, 0.17, length(whole1) / hsTall); // (its links are pushed together: the first says nothing about its length)
	vec3 next1 = hsWay(min(k + 1, last), start), before1 = hsWay(max(k - 1, 0), start), here1 = hsWay(k, start), line = mix(next1 - before1, whole1 * 0.1, stubble);
#if defined( HS_APART ) && !defined( HS_MORE )
	// half way to the next place, on the curve through this one and those beside it (one more place would be read for every hair)
	if (hsRow - float(k) > 0.25) {
		if (k == 0) before1 = -next1;
		line = mix(next1 - here1, whole1 * 0.1, stubble);
		here1 = 0.75 * here1 + 0.375 * next1 - 0.125 * before1;
	}
#endif
	vec3 T = normalize(line + up * 1e-6);
	// Once it has left the scalp a hair hangs BESIDE its guide, in the same layer: with all of its place on the scalp kept, one from nearer the
	// crown would hang through the head, and one from further out would stand off it
	vec3 way0 = mix(here1, (whole1 + up * length(whole1) * (0.18 HS_S(- 0.08 * sleek)) * (1.0 - (hsThread > 2.5 ? 0.75 : 0.6) * hsWet)) * t, stubble); // and a little off the skin, not in and out of it
#ifdef HS_FEW
	if (brow > 0.0) {
		int half0 = (last + 1) / 2;
		float h1 = pow(float(half0) / float(last), hsCut.z);
		// (it bulges over the skin, but hardly to a side: there its end was a hook)
		vec3 bulge = hsWay(half0, start) - whole1 * h1, out2 = normalize(start + whole1 * h1 - hsRound.xyz);
		bulge = (mix(bulge, out2 * max(0.0, dot(bulge, out2)), 0.8)) / (h1 * (1.0 - h1));
		way0 = mix(way0, whole1 * t + bulge * t * (1.0 - t) + out2 * 0.022 * hsTall * smoothstep(0.0, 0.4, t), brow); // (and a little off it: a flat forehead cut pieces out of them)
		T = normalize(mix(T, normalize(whole1 + bulge * (1.0 - 2.0 * t) + up * 1e-6), brow));
	}
#endif
	// (by how far down the hair it is, which only grows. By how far it had left its own tangent, it swung back out halfway: a sharp corner)
	float gone = t * reach;
	off = mix(off, aside * dot(off, aside), 0.85 * smoothstep(0.0, 6.0 * length(off) + 0.15 * reach + 1e-5, gone));
	vec3 toLock = mix(lock, aside * dot(lock, aside), 0.85 * smoothstep(0.0, 6.0 * length(lock) + 0.15 * reach + 1e-5, gone)); // and its lock's middle hangs there too
#ifdef HS_APART
	// a phone's few hairs beside a face stay one closed lock: each with a turn of its own, they were an open cage on bare skin
	float shut = fine ? 0.0 : smoothstep(0.03, 0.045, hsForm.z / hsTall) * max(1.0 - smoothstep(0.9, 1.0, edge), 0.85 * smoothstep(0.15, 0.5, dot(normalize(start - hsRound.xyz), hsFace))) * (1.0 - hsWet) * (1.0 - hsFine.z), luck1 = mix(aRand.y, 0.4 + 0.2 * fract(hsGuide.x * 0.618 + 0.31), shut); // (and next to each other they swing in step)
#else
#define shut 0.0
#define luck1 aRand.y
#endif
	// hair draws together toward its tips; soaked, all of it at once
	// (dry, the bed gathers little: it has to close the gaps between the locks, or skin shows there as a slit)
	float pull = mix(hsView.w * smoothstep(0.0, mix(0.7, 1.0, firm), t) * aLock.w * (loose ? 0.15 : bed ? 0.12 : 1.0), (0.55 + 0.45 * t) * smoothstep(0.0, 0.3, t) * mix(0.35 * thinned, mix(0.4 + 0.6 * aLock.w, 1.0, max(0.7 * max(fallen, hsSoaked), hsCurls * smoothstep(0.15, 0.6, t))), hsGather), soak);
	pull = mix(pull, (bed ? 0.45 : 0.75) * smoothstep(0.0, 0.35, t), shut);
	// locks lie over and under each other
	// (mostly the one that comes from further up lies on top, or a crown looks like scales)
	float high = bed ? 0.05 : loose ? 0.5 + 0.7 * aRand.y : 0.12 + 0.6 * aRand.y + 0.3 * aRand.w, lift = bed || loose ? high : 0.4 + 0.35 * high;
	float puff = hsForm.y * HS_S((1.0 - 0.7 * sleek) *) (1.0 - 0.93 * hsWet) * lift * (1.0 + 0.35 * smoothstep(0.03, 0.05, hsForm.z / hsTall)); // curls push each other off the head
	// short soaked hair cannot reach the middle of its lock: it would lie there like a star. Its end comes closer than its middle
	float bent = 0.3 + 0.25 * t * t + fallen * (0.2 + 0.45 * t); // a fallen spike is long enough
	pull *= 1.0 - 0.7 * stubble;
	pull *= 1.0 - 0.4 * (1.0 - hsWet) * (1.0 - firm) * (1.0 - smoothstep(0.3, 0.65, reach / hsTall)); // dry short hair hardly gathers: its tufts lay on a crown like shingles
#ifdef HS_APART
#define veil 0.0
#else
	// soaked and long, the bed hangs as a curtain behind the locks: drawn into them with the rest, one saw through between two of them. Its tips go with their lock, or wet ends are a brush
	float veil = bed ? soak * smoothstep(0.3, 0.65, reach / hsTall) * (1.0 - 0.7 * smoothstep(0.55, 1.0, t)) : 0.0;
	pull *= 1.0 - 0.9 * veil;
#endif
	pull *= mix(1.0, min(1.0, bent * reach / max(length(lock), 1e-5)), soak);
	pull *= 1.0 - 0.45 * smoothstep(0.7, 1.0, t) * (1.0 - hsWet) * (1.0 - firm); // dry, a lock opens again at its end
	// thick where they leave the head, one point at the end, and none of them hangs quite straight
	float drawn = 1.0 - ((0.3 + 0.3 * hsSoaked) * soak * (1.0 - snug) * smoothstep(0.05, 0.4, t) + mix(0.68, 0.95, fallen) * point * t * t) * min(1.0, bent * reach / max(length(off), 1e-5));
	// Short soaked hair: toLock already takes it to the middle of its lock. Drawn in twice it met halfway and came out on the other side, a
	// fan with a waist. What is left of its own place shrinks to nothing at the tip, once: one narrow bundle, one point
	float bundle = max(fallen, soak * (1.0 - smoothstep(0.3, 0.7, reach / hsTall))) * thinned;
	vec3 loose1 = off;
	off *= mix(drawn, max(pull + (1.0 - pull) * (1.0 - smoothstep(0.0, 1.0, t)), 1.0 - bent * reach / max(length(off), 1e-5)), bundle);
	off = mix(off, loose1, veil);
	vec3 p = start + way0 + off + toLock * pull + up * puff * (1.0 - exp(-5.0 * t)) * (1.0 - 0.35 * t);
#ifndef HS_APART
	// (not soaked curls: theirs lie over dark hair, and gone pale there they were light stripes)
	// a dry hairline is no rake: each hair leaves the skin at an angle of its own and swings back into its lock, so some cross
	float own2 = fine ? 0.0 : (1.0 - smoothstep(0.6, 1.0, edge)) * (1.0 - 0.6 * hsWet) * (1.0 - hsCurls * smoothstep(0.0, 0.3, hsWet)) * (1.0 - smoothstep(0.8, 1.6, aRoot.w)), luck2 = fract(aRand.x * 41.3 + aRand.z * 7.1) * 2.0 - 1.0;
	if (own2 > 0.0) {
		vec3 beside2 = normalize(cross(up, T) + vec3(1e-6));
		float back2 = gone / (0.16 * hsTall), turn2 = 0.36 * own2 * luck2 * exp(-back2); // (slowly: within 0.07 of a head it was a kink)
		p += beside2 * turn2 * gone;
		T = normalize(T + beside2 * turn2 * (1.0 - back2));
	}
#endif
	// no two spikes stand alike
	p += (M * vec3(sin(aRand.y * 91.0), 0.4 * sin(aRand.y * 57.0), cos(aRand.y * 91.0))) / max(length(M[0]), 1e-5) * reach * 0.36 * t * (0.55 + 0.6 * t) * firm;
	// and each is a few smaller ones that part toward their points, not one flat blade
	float third = floor(aRand.z * 3.0), round = 2.0944 * third + 40.0 * aRand.y;
	p += ((aside * cos(round) + cross(T, aside) * sin(round)) * 0.085 + (aside * (aRand.x - 0.5) + cross(T, aside) * (fract(aRand.z * 3.0) - 0.5)) * 0.07) * reach * t * firm;
	float joined = 0.0, beside = 0.0, between = 0.0, other = 0.0; // how far this hair is one lock with its neighbours, where it is across that, and how far they still are apart
	if (soak > 0.0 && !fine) {
		// and neighbouring guides into one lock, thick and with one tip, that swings a little to its own side
		float lead = texelFetch(hsTex, ivec2(last + 1, g0), 0).w, turn = fract(lead * 0.618 + 0.31);
		float join = soak * hsTogether(lead, last, 1.0 + 2.0 * hsSplit) * smoothstep(0.35 - 0.1 * hsSplit - 0.12 * hsClump, 1.0 - 0.3 * hsSplit - 0.05 * hsClump, t) * mix(0.15, 0.85 + 0.15 * hsSplit, max(hsGather, hsSplit * (1.0 - held))) * max(edge, 0.9 * hsSplit) * (1.0 - 0.9 * max(mix(snug, held, hsSplit), 0.5 * fallen)); // a fallen spike is as short as the way to its neighbour: pulled all the way there it bends, and a crown of those is felt. Late: a chord between two guides would cut through the head
		vec3 over = hsCell(k, lead) - hsCell(k, hsGuide.x);
		// soaked through, a bob turns round the head instead, by the angle between where the two end: half way down its leader may hang somewhere else, and
		// the straight way there left the round of the head, a loop of hair stood off one side
		vec2 mine = hsCell(last, hsGuide.x).xz - hsRound.xz, theirs = hsCell(last, lead).xz - hsRound.xz;
		float round1 = hsTurnTo(mine, theirs) * hsSplit, bend1 = (round1 + 0.9 * hsSplit * hsTurnTo(p.xz - hsRound.xz, hsCell(k, hsGuide.x).xz - hsRound.xz)) * join * (1.0 - hsClump * veil) * (1.0 - 0.35 * hsClump), // (and to the middle of its own lock)
			 c1 = cos(bend1), s1 = sin(bend1);
		over *= 1.0 - hsSplit;
		join *= 1.0 - veil;
		join *= min(1.0, (hsThread > 2.5 ? mix(0.3, 0.15, hsWet) : mix(0.3, 0.6, fallen) + 0.3 * swept) * reach / max(length(over), 1e-5)); // short hair does not reach (a crop's bent sideways into a shelf on the forehead)
		p += over * join + up * length(over) * 0.3 * join * (1.0 - 0.9 * smoothstep(0.45, 0.8, t)); // round the head, not through it
		vec2 at1 = p.xz - hsRound.xz;
		at1 = vec2(c1 * at1.x - s1 * at1.y, s1 * at1.x + c1 * at1.y);
		if (hsSplit > 0.0) p.xz = hsRound.xz + at1; // (otherwise not touched at all)
		joined = smoothstep(0.1, 0.5, join);
		if (hsClump > 0.0) p -= normalize(vec3(p.x - hsRound.x, 0.0, p.z - hsRound.z) + vec3(1e-6)) * hsTall * 0.03 * hsClump * veil * smoothstep(0.3, 0.6, t);
		other = abs(lead - hsGuide.x) > 0.5 ? joined : 0.0; // it has run into another's lock: that one has its line already
		// it runs the way of the lock it is in now: each its old way, their lines of shine cut each other
		T = normalize(mix(T, normalize(hsCell(min(k + 1, last), lead) - hsCell(max(k - 1, 0), lead) + up * 1e-6), join * (1.0 - hsSplit)));
		if (hsSplit > 0.0) {
			T.xz = vec2(c1 * T.x - s1 * T.z, s1 * T.x + c1 * T.z) + vec2(-at1.y, at1.x) * round1 * soak * 2.0 * smoothstep(0.25, 0.45, t) * (1.0 - smoothstep(0.5, 0.7, t)) / max(reach, 1e-5);
			T = normalize(T);
		}
		// where it hangs free, heavy with water, it hangs closer in than dry hair
		vec3 far1 = p - hsRound.xyz;
		p -= (far1 - T * dot(far1, T)) * 0.12 * hsSplit * smoothstep(0.45, 0.9, t) * (1.0 - 0.5 * hsClump);
		if (hsClump > 0.0) p += normalize(vec3(far1.x, 0.0, far1.z) + vec3(1e-6)) * hsTall * 0.1 * (fract(lead * 0.7549 + 0.17) - 0.5) * hsClump * joined * smoothstep(0.35, 0.8, t); // one clump lies over the next
		beside = dot(p - hsCell(k, lead), aside);
		between = (length(over) + abs(round1) * length(at1)) * (1.0 - join);
		p += aside * reach * soak * (1.0 - 0.8 * fallen) * (0.07 * (turn - 0.5) * t * t + 0.02 * sin(turn * 40.0 + t * 7.0) * t);
	}
	// curls turn together within a lock, and hang out straighter when wet
	float radius = fine ? 0.0 : hsForm.z * (1.0 - 0.55 * hsWet) * (0.7 + 0.6 * luck1) * (1.0 - 0.33 * shut) * (loose ? 0.6 + 0.4 * max(hsWet, shut) : 1.0);
	// long hair hangs in broad locks that swing wider to their ends, no two alike
	radius *= (1.0 + hsCut.w * smoothstep(0.1, 0.9, t) * (1.0 - 0.4 * hsWet)) * (1.0 - 3.5 * springs.w);
	float turns = hsForm.w * (1.0 + min(hsCut.w, 1.0) * 0.5 * (fract(luck1 * 7.13) - 0.6)) * hsOwnTurns(luck1);
	if (fine) {
		vec3 way = M * aLock.xyz;
		way -= up * dot(way, up) * (aRoot.w > 0.0 ? 0.8 : 0.5) * hsWet; // wet, beside a parting they lie down, but not flat: that was dashes on the skin
		way = mix(way, normalize(hsCell(min(HS_SECOND, last), hsGuide.x) - hsCell(0, hsGuide.x) + up * 1e-6) * length(way), (hsThread > 2.5 ? 0.85 : 0.55) * swept * min(1.0, 2.0 * aRoot.w)); // (the way the hair over them runs)
#ifndef HS_APART
		// a computer has more of them, and thicker: standing they were bristles in the air from the side. They lie along the hair over them, each at a small angle of its own
		vec3 with1 = hsCell(min(HS_SECOND, last), hsGuide.x) - hsCell(0, hsGuide.x);
		with1 = normalize(with1 - up * dot(with1, up) + T * 1e-4);
		way = mix(way, normalize(with1 + normalize(cross(up, with1) + vec3(1e-6)) * (fract(aRand.x * 23.1 + aRand.y * 5.7) - 0.5) * 0.9 + up * 0.12) * length(way), (1.0 - firm) * (1.0 - min(1.0, 2.0 * aRoot.w)));
#endif
#ifdef HS_SLEEK
		vec3 run = M * -hsUpward; // combed down the head, all one way: by their guides' ways they crossed
		run = normalize(run - up * dot(run, up) + T * 1e-6);
		if (HS_LAID) way = mix(way, normalize(mix(normalize(way - up * dot(way, up) + run * 1e-6), run, 0.86) + up * 0.05) * length(way) * (1.35 - 0.3 * aGuide.w) * (0.4 + 0.65 * fract(aRand.x * 19.7 + aRand.w * 3.3)), sleek); // closer and shorter: standing off they were a shaggy coat
		else way = mix(way, (normalize(mix(normalize(way - up * dot(way, up) + run * 1e-6), run, 0.72) + up * 0.12)) * length(way) * (1.35 - 0.3 * aGuide.w), sleek);
#endif
		way *= 1.0 + swept * min(1.0, 2.0 * aRoot.w) * mix(1.1, 4.0, fallen); // soaked, a nape's short hairs lie down, and all of their length is seen
		float size = length(way);
		vec3 bend = (normalize(hsCell(min(HS_SECOND, last), hsGuide.x) - hsCell(0, hsGuide.x) + up * 1e-6) * 0.6 - up * 0.3) * size;
#ifndef HS_APART
		bend -= up * max(0.0, dot(bend, up)) * (1.0 - firm) * (1.0 - min(1.0, 2.0 * aRoot.w)); // (its guide leaves the skin outward: bent that way it was a bristle in the air)
#endif
		HS_S(bend = mix(bend, (run * 0.25 - up * 0.12) * size, sleek);)
		p = hsCell(0, hsGuide.x) + M * aRoot.xyz HS_S(+ run * hsTall * sleek * (0.13 * aGuide.w * aRand.z * aRand.x - 0.07 * (1.0 - smoothstep(0.0, 0.35, aGuide.w)) * aRand.y)) + way * t + bend * t * t;
		vec3 near = M * aRoot.xyz;
		near = (near - up * dot(near, up)) * swept * min(1.0, 2.0 * aRoot.w) * min(0.5, 0.5 * size / max(length(near), 1e-5)); // and a few of them share a point
		p -= near * t * t;
		T = normalize(way + (bend - near) * 2.0 * t + up * 1e-6);
	}
	// (a wave swings in by two radii at most)
	float clearOf = 0.1 * hsTall + 2.2 * radius;
	vec4 skin = fine || hsSkullWide.w <= 0.0 ? vec4(up, 0.0) : hsOff(p, up, clearOf);
	vec3 swing = vec3(0.0);
	float grow = 0.0, open = 1.0;
	if (radius > 0.0) {
		vec3 a = normalize(aside - T * dot(aside, T) + vec3(1e-6)), b = cross(T, a);
		float seed = luck1 * (6.2832 - 3.8 * hsWet) + (loose ? aRand.x * 40.0 * (1.0 - shut) - 6.2832 * hsWet * (fract(aRand.x * 6.3662 + 0.5) - 0.5) : (aRand.x - 0.5) * (0.7 - 0.5 * hsWet)); // water draws a loose hair into step with its lock: out of step they were a net
		float late = max(0.0, 2.0 * t - 1.0), slow = 1.0 - 0.8 * hsWet * late; // wet, it turns ever slower toward the tip: an end in the middle of a bend was a hook
		float turn = 6.2832 * turns * (t - 0.2 * hsWet * late * late) + seed;
		grow = smoothstep(0.0, 0.3 + 0.15 * hsWet * hsCurls, t);
		open = hsOpen(skin, radius, hsTall);
		open *= 1.0 - 0.7 * hsWet * hsCurls * (1.0 - open); // water presses it flat on the head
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
	if (!fine && hsThread < 1.5 && hsSkullWide.w > 0.0 && skin.w < clearOf) {
		// (short hair lies on the skin on purpose, hsThread over 1.5)
		vec3 over = hsOver(skin, swing, radius * grow * open, high, hsTall) * smoothstep(0.0, 0.08, t);
		p += swing + over;
		T = normalize(T - skin.xyz * min(0.0, dot(T, skin.xyz)) * smoothstep(0.0, 0.012 * hsTall, length(over)));
	} else p += swing;
#ifdef HS_SLEEK
	// and it eases onto the skull there: standing off it, its end was a corner in the outline
	vec3 out1 = p - hsRound.xyz + hsBelow.xyz * dot(p - hsRound.xyz, hsBelow.xyz) * -hsTall * hsTall;
	p -= normalize(out1 + up * 1e-6) * hsTall * 0.022 * (0.3 + 0.7 * high) * back1 * smoothstep(0.26, 0.5, dot(hsBelow.xyz, p) + hsBelow.w) * smoothstep(0.0, 0.5, t);
#endif
	vec3 toEye = isOrthographic ? vec3(viewMatrix[0][2], viewMatrix[1][2], viewMatrix[2][2]) : cameraPosition - p;
	float far = isOrthographic || hsView.x < 0.0 ? 1.0 : max(length(toEye), 1e-3), scale = abs(hsView.x);
#ifdef HS_ROUND
	if (carry > 0.0) {
		// it lies where the sky's light is mirrored on a round lock (hsLine)
		vec3 eye = toEye / far, away = normalize(p - hsRound.xyz + vec3(1e-6)), o = away - T * dot(away, T);
		// where a hair stands on end, or curls, that side changes at every step and the line had corners: there it stays in the middle of its lock
		curly = smoothstep(0.1, 0.5, radius * 6.2832 * turns / max(reach, 1e-5));
		float steady = smoothstep(0.15, 0.5, length(o)) * (1.0 - 0.85 * curly * (1.0 - hsCurls));
		o = normalize(o + vec3(1e-6));
		vec3 s = cross(T, o);
		vec3 h = normalize(normalize(vec3(0.0, 1.0, 0.0) + 0.9 * away) + eye);
		carryAt = dot(normalize(h - T * dot(h, T) + 1e-4 * o), s);
		carryAt /= sqrt(1.0 + 2.0 * carryAt * carryAt); // to 0.58 at most, without a corner
		float half1 = hsLockWide * length(M[0]) * max(0.3, 1.0 - pull);
		p += away * 0.7 * curly * radius * carry * smoothstep(0.0, 0.3, t); // or a curl swings into a forehead, and the skin cuts it off square
		p += (s * carryAt * steady * half1 + eye * (half1 + 0.004 * hsTall)) * carry * smoothstep(0.0, 0.2, t);
	}
#endif
	vec3 side = normalize(cross(T, toEye) + vec3(1e-7));
	// thinner than a pixel would shimmer: from there on fewer hairs, as wide as a pixel, each leaving by narrowing
	float px = hsForm.x * scale / far;
	float keep = clamp(px / 1.1, 0.06, 1.0);
#ifdef HS_APART
	float blade = smoothstep(2.0, 4.5, px) * (1.0 - hsFine.z) * (1.0 - hsWet); // from near the few hairs a phone draws at first are blades: the lowest are less wide there, and all have longer points (phoneFragment parts what is left of them)
#else
#define blade 0.0
#endif
	#ifdef HS_FRINGE
	float rank = float(gl_InstanceID) / hsMany;
#else
	// by its place in the coat, less the stubble of a clipped nape that stands among the first (strandsCore.js sendOrder)
#ifdef HS_PLACE
	float place = floor(aPlace);
#else
	float place = float(gl_InstanceID);
#endif
	float rank = place < 0.6 * hsView.z + hsNape ? place / (hsView.z + hsNape / 0.6) : (place - hsNape) / hsView.z;
#endif
#ifdef HS_FRINGE
	if (fine && aRoot.w > 0.0) rank = mix(rank, 0.6 * aRand.x, aRoot.w); // stubble thins out like the rest from afar: gone first, it left a cap over bare skin
#endif
#ifdef HS_APART
	if (fine && aRoot.w <= 0.0) rank = mix(rank, 0.88 + 0.12 * rank, smoothstep(0.9, 1.0, hsFine.z)); // the short ones of a fine head's parting and hairline are for a look from near: from further off they were a tuft of dots
	float last1 = keep * hsFine.x;
	float stay = last1 >= 1.0 ? 1.0 : 1.0 - smoothstep(last1 - max(keep >= 1.0 ? hsFine.y : 0.25 * last1, 1e-5), last1, rank);
#else
	float stay = keep >= 1.0 ? 1.0 : 1.0 - smoothstep(keep * 0.75, keep, rank);
#endif
#ifdef HS_MORE
	if (!fine && place >= hsMore.x) stay *= hsMore.y;
#endif
	// longest in the middle of its lock, soaked even more so: that is what makes it end in a point and not in a tab. The bed is cut shorter
	// a fallen spike keeps its length and thins out over most of it: cut short it would be stubble
	float share = 1.0 - (1.0 - mix(hsCut.y, 0.85, fallen)) * (aRoot.w < 0.8 ? aRoot.w * (1.0 - carry) : aRoot.w), ends = share * (1.0 + 0.6 * soak * (share - 1.0)) * mix(mix(mix(0.95, 0.68, firm), mix(0.84, 0.9, fallen), soak), 1.0, aRand.y) * (1.0 - 0.14 * third * firm) * (1.0 - 0.13 * aRand.z * aRand.z * aRand.z * (1.0 - firm)) * (bed ? 0.98 : 1.0);
	// a soaked crop's hairline: shorter hairs, seen from the root on (hsF). Their dark ends alone were loose tufts on the forehead
	float rim = fine ? 0.0 : soak * (1.0 - smoothstep(0.8, 1.0, edge)) * (1.0 - smoothstep(0.3, 0.65, reach / hsTall));
	ends *= 1.0 - 0.55 * rim * (1.0 - 0.7 * hem);
	// clipped far shorter than its lock (a nape): its colour runs over the length it has. By its place along the whole hair only its dark root was
	// left of it, and the wide dark ones of the bed ended in blunt tips: a black belt
	float clipped = fine ? 0.0 : smoothstep(0.8, 1.6, aRoot.w), shown = mix(t, min(1.0, t / max(ends, 0.05)), clipped);
	// a nape's hairs and a dry short crown's end at all heights: all at one, they were a straight edge across the head and shingles on top
	float crown = aGuide.w * (1.0 - hsWet) * (1.0 - firm) * (1.0 - smoothstep(0.3, 0.65, reach / hsTall));
	ends *= 1.0 - max(0.45 * (1.0 - firm) * clipped, 0.54 * crown) * aRand.w * aRand.w;
	// soaked, each lock over a nape ends at its own height, and hairs beside a lock at the hairline end sooner than it does: no straight edge, no fishbones
	ends *= 1.0 - swept * (0.7 * fract(hsGuide.x * 0.7549 + 0.17) * smoothstep(0.6, 1.2, aRoot.w) + 0.3 * hem * smoothstep(0.006, 0.03, length(lock) / hsTall));
	// a soaked crop's long top ends lock by lock at every height over the fade: all on one line, it was a ledge
	if (hsThread > 2.5) ends *= 1.0 - 0.5 * hsWet * (1.0 - aGuide.w) * fract(hsGuide.x * 0.7549 + 0.17);
	HS_S(if (!fine) ends = mix(ends, min(1.0, (0.6 + 1.4 * aRand.z) * ends), sleek * clipped);) // the last long ones run out over a dry fade: short, they ended in a ledge
	if (hsClump > 0.0 && !bed) ends *= 1.0 - 0.03 * hsClump * fract(texelFetch(hsTex, ivec2(last + 1, g0), 0).w * 0.4142 + 0.23); // and each ends at its own height
	if (fine) ends = 1.0;
#ifndef HS_FRINGE
	else ends *= 1.0 - 0.07 * max(0.0, hsSoft - 1.0); // a blunt cut keeps its length: there the soft ends reach past it
#endif
	// (a fine hair gives up colour only over bare skin, aBlend.xy: an end that lies back over the hair is frost if it is pale)
	// never under a pixel wide: a thinner ribbon is a row of dots and steps. What it lacks in width it gives up in colour
	// where skin is under it (the hairline, a fine hair), and the number of hairs does the rest (keep)
	float pixel = far / scale;
	float width = fine ? hsForm.x * (0.5 + 0.4 * aRoot.w) * (1.0 + 0.9 * swept * min(1.0, 2.0 * aRoot.w)) : hsForm.x / sqrt(keep) * max(1.0, 1.1 / max(px / sqrt(keep), 1e-3)) * (bed ? mix(mix(HS_BED, min(HS_BED, 2.0), blade), 1.1, max(clipped, hsWet * (1.0 - smoothstep(0.3, 0.65, reach / hsTall)))) : 0.6 * mix(0.2, 1.0, edge) * (1.0 - 0.35 * stubble));
#ifdef HS_FEW
	if (fine && aRoot.w > 0.0) width *= 0.55; // clipped hair is fine hair
#endif
#ifdef HS_APART
	// a phone's fine top layer: narrow hairs of mixed widths, each finer toward its end; the wide ones lie under them and fill. All alike they were flat ribbons, and a seam where two locks cross
	if (!fine && !bed && hsFine.z > 0.0) {
		float own2 = fract(aRand.x * 31.7 + aRand.y * 11.3);
		width *= mix(1.0, mix(mix(0.42, 1.15, own2 * own2), 1.0, 0.7 * hsWet) * mix(1.0, 0.7, smoothstep(0.35, 1.0, t) * (1.0 - hsWet)), hsFine.z);
	}
#endif
#ifdef HS_APART
	if (!fine) width *= 1.0 - 0.45 * blade * smoothstep(3.0, 5.5, width / pixel) * smoothstep(0.0, 0.4, t); // the widest of them were flat pale blades beside a face
#endif
#ifndef HS_APART
	// long hair's lowest layer is wider where it hangs free: specks of what is behind showed through it, and wet a slit beside the face (dry, twice as wide was flat blades)
	if (bed) width *= 1.0 + max(veil * smoothstep(0.15, 0.4, t), 0.5 * (1.0 - hsWet) * (1.0 - firm) * smoothstep(0.3, 0.65, reach / hsTall) * smoothstep(0.25, 0.5, t));
#endif
	if (bed && edge <= 0.85) width *= mix(0.25, 1.0, smoothstep(0.1, 0.4, t)); // thin where they leave the temple: wide there, they were bands on the skin
	float thin = isOrthographic ? 1.0 : clamp(width / pixel, 0.0, 1.0);
	hsF = fine ? clamp(1.0 - thin * (1.0 - 0.6 * t), 0.25 + 0.6 * t, 0.95) * (1.0 - smoothstep(0.0, 0.03, aBlend.x + aBlend.y * t)) * (0.75 - 0.6 * hsWet) * (1.0 - 0.8 * swept * min(1.0, 2.0 * aRoot.w)) : (1.0 - edge) * (1.0 - smoothstep(0.02, 0.12, t)) * max(0.55, 1.0 - thin) * (1.0 - 0.4 * hsWet);
	float rise = smoothstep(0.0, min(0.03 + 0.12 * aRand.y, 0.35 * reach / hsTall) * (1.0 - 0.75 * max(atLine, clipped)), t * reach / hsTall); // (at a parting soon: it is only this narrow)
	if (!fine) hsF = max(hsF, 0.4 * (1.0 - rise) * (1.0 - smoothstep(0.7, 1.0, edge)) * (1.0 - 0.6 * hsWet)) * (1.0 - 0.7 * rim);
	// from afar the last ones of a clipped nape are dots, not hairs: they leave one by one, and what stays is a little lighter
	float speck = clipped * (1.0 - smoothstep(0.15, 0.9, edge)) * (1.0 - smoothstep(0.5, 1.4, px));
	stay *= 1.0 - smoothstep(0.7 * aRand.z, 0.7 * aRand.z + 0.3, speck);
	if (!fine) hsF = max(hsF, 0.22 * min(1.0, 2.0 * speck));
	float tone = fine && !isOrthographic && hsView.x > 0.0 ? min(1.0, 4.0 * aRoot.w) * (1.0 - smoothstep(230.0, 290.0, hsTall * scale / far)) : 0.0; // the skin has their colour (hrTone)
	stay *= 1.0 - smoothstep(0.75 * aRand.z, 0.75 * aRand.z + 0.25, tone);
#ifdef HS_APART
	// from near a short one that stands on bare skin by itself looked stuck on, and one beside the face was a pale dash on the shade there: only those at the edge of the hair stay
	if (fine && aRoot.w <= 0.0 && min(1.0, 2.5 * blade) * (1.0 - smoothstep(-0.004, 0.006, aBlend.x)) > 0.98 * aRand.x) stay = 0.0;
	if (fine && aRoot.w <= 0.0) stay *= 1.0 - min(1.0, 2.5 * blade) * smoothstep(0.16, 0.2, dot(hsBelow.xyz, start) + hsBelow.w);
#endif
	if (!fine && fract(aRand.z * 7.0 + aRand.x) < 0.45 * hem) stay = 0.0; // and fewer hairs start there, or each lock has a comb at its root
	// soaked long hair lies tight in its clumps: two thirds of a lock's hairs are never seen, and drawn they cost half a millisecond a head. The lowest all stay, or there are holes
	if (!fine && !first && !bed && edge > 0.98 && fract(aRand.x * 13.7 + aRand.z * 5.3) < 0.2 * hsClump) stay = 0.0;
	// a soaked crop's locks lie on each other: half its hairs are never seen, and drawn they cost a quarter more than dry ones
	// (at the back they stay over the fade and round the crown, where skin would show)
#ifndef HS_DRY
	if (!fine && hsThread > 2.5 && hsWet > 0.0) {
		float behind = 1.0 - smoothstep(-0.35, 0.1, dot(normalize(start - hsRound.xyz), hsFace));
		if (fract(aRand.x * 13.7 + aRand.z * 5.3) < (bed ? 0.6 : 0.55) * hsWet * (1.0 - behind * max(smoothstep(0.05, 0.35, aRoot.w), 0.6 * sin(3.14159 * aGuide.w)))) stay = 0.0;
	}
#endif
	float inLock = swept;
#ifdef HS_PHONE_WET
	if (hsThread < 1.5) inLock = max(inLock, hsWet * (1.0 - hsGlint)); // (a phone drew only bits of them: ticks on the forehead)
#endif
	if (fine && aRoot.w <= 0.0 && aRand.z > 0.1) stay *= 1.0 - inLock; // soaked, a forehead's loose short hairs lie in the locks: left alone they are dashes
	// soaked curls: the short hairs at a temple lie across the locks, a ladder, and a stray long one hangs over the cheek like a wire. Water takes both into the locks
	if (fine ? aRand.z > 0.1 * hsGlint : loose) stay *= 1.0 - smoothstep(0.3, 0.8, hsWet) * (fine && aRoot.w <= 0.0 ? max(hsCurls, 1.0 - hsGlint) : hsCurls); // (those of a forehead from the first waves on, hsGlint)
	if (fine) hsF *= 1.0 - aRoot.w * mix(0.1, 0.85 * (1.0 - smoothstep(0.9, 1.5, px)), smoothstep(0.4, 0.8, px)); // half way they keep their colour: they are the fade; the few that stay from afar break up the scalp's shade, no crumbs on it
	if (fine && aRoot.w <= 0.0) hsF = max(hsF, 0.95 * hsWet * (1.0 - smoothstep(0.0, 0.4, t))); // soaked, it comes out of the skin in the skin's colour
	width = (isOrthographic ? width : max(width, (fine ? 0.8 + 0.4 * aRoot.w : 0.8 + 0.4 * hsWet * hsCurls) * pixel)) * stay; // a whole pixel made straw of blond hair from afar
	// tips narrow, but not under a pixel: there they would break into dots
#ifdef HS_APART
#define early 0.0
#else
	// dry and long they narrow over the last half, not at the very end (ending at more heights instead, a bob let the head through)
	float early = fine || bed ? 0.0 : 0.25 * (1.0 - firm) * (1.0 - hsWet) * smoothstep(0.3, 0.65, reach / hsTall);
#endif
	float taper = 1.0 - smoothstep(ends * (1.0 - hsCut.x - early - 0.2 * blade - mix(0.12, 0.35, max(fallen, swept * clipped)) * hsWet), ends, t) * 0.9;
	// nor does it start with a square end: it comes up thin and dark, one sooner than the other, or the roots stand in a row like a saw
	taper *= mix(0.2, 1.0, rise);
	// a soaked crop's shortest hairs are thin and a little in the skin's colour: solid and black, their stubs were specks at the edge of the long ones
	float stubby = hsThread > 2.5 ? hsWet * clipped : 0.0;
	width *= 1.0 - 0.45 * stubby;
	if (!fine) hsF = max(hsF, 0.15 * stubby);
	width *= max(taper, min(1.0, (0.9 + (fine ? 0.0 : 0.2 * hsWet * hsCurls)) * far / max(width * scale, 1e-6))) * (t > ends + 1e-3 ? 0.0 : 1.0);
#ifdef HS_SLEEK
	// the long top runs into the clipped back and sides hair by hair, over a quarter of the head: ending together, it was a bowl's rim
	float topped = 1.0;
	if (!fine) {
		float own1 = pow(fract(aRand.x * 13.7 + aRand.z * 5.3), 2.5);
		float until = max(mix(0.24, 0.7, own1), from1 + 0.03 + 0.2 * own1);
		float point1 = 0.07;
#ifdef HS_APART
		until -= 0.2 * (1.0 - hsFine.z) * fract(aRand.y * 23.3 + aRand.x * 5.1) * smoothstep(0.3, 0.5, until); // (few as they are at first, the last of them stood in one row of spikes)
		point1 = mix(0.16, 0.07, hsFine.z);
#endif
		topped = 1.0 - back1 * smoothstep(until - point1, until, dot(hsBelow.xyz, p) + hsBelow.w);
		width *= topped;
	}
#endif
	hsGone = stay <= 0.0;
	float hsFaint = 0.0;
	bool whole1st = edge < 0.98; // skin is all round it
	float handed = (whole1st ? min(abs(hsTips), 1.0) : max(0.0, abs(hsTips) - 1.0)) * smoothstep(0.3, 0.7, soak);
#ifndef HS_APART
	bool ours1 = whole1st && edge < HS_OUTER && (aRand.w >= 0.3 || edge <= 0.5) && hsTips < 0.0, near1 = ours1 && hsWet <= 0.3; // (dry the outer rows only, and only where they come up: all of it cost a millisecond)
	// only where skin is behind it: from behind, a forehead's hairs rise past the edge of the head, and soft that far up they stood there as a pale tuft
	float early1 = near1 ? 0.14 * (1.0 - smoothstep(0.1, 0.4, dot(up, toEye / far))) : 0.0, along1 = float(k) / hsView.y + early1;
	if (ours1) handed = max(handed, min(-hsTips, 1.0)); // (under 0) a bob's and long hair's hairline is soft dry too: solid, a hair thinner than a pixel is a row of dots
#else
	const bool near1 = false;
	const float along1 = 0.0;
#endif
	// at a hairline its first piece is a point, from no width at all: the picture's own samples do the rest (half see-through roots cost a quarter of
	// the whole head). Not at a parting: there it leaves a bald strip
	float solid1 = width;
	if (!fine) width *= mix(1.0, smoothstep(0.0, 0.7, rise), (1.0 - smoothstep(0.8, 1.0, edge)) * (1.0 - 0.7 * hsWet));
#ifndef HS_APART
	if (own2 > 0.0) {
		// and shows from a place of its own on, no clear line on the forehead, and only little by little: thin and pale where it leaves the skin, or it is a bristle
		float seen2 = smoothstep(0.0, (1.0 - 0.5 * hsWet) * (0.08 + 0.1 * fract(aRand.y * 5.3 + aRand.x * 31.7)), gone / hsTall - 0.1 * fract(aRand.y * 17.9 + aRand.z * 3.3));
		float fades2 = own2 / (1.0 - 0.6 * hsWet); // (soaked it turns less, but fades as much: dark dashes stood on the skin. By its colour alone: thinned, wet curls were pepper there)
		width *= mix(1.0, seen2, own2 * (1.0 - hsWet));
		hsF = max(hsF, mix(0.75, 0.88, hsWet) * fades2 * (1.0 - seen2) * smoothstep(0.12, 0.4, dot(up, toEye / far))); // (only with skin behind it: past the edge of the head it was a pale stub)
	}
#endif
#ifdef HS_APART
	// from near, under a pixel wide it was a row of dashes: it stays a pixel wide there and goes over into the skin instead
	float dark1 = smoothstep(0.29, 0.36, dot(hsBelow.xyz, start) + hsBelow.w), bare1 = (1.0 - smoothstep(0.3, 0.8, edge)) * (1.0 - dark1), least1 = mix(min(solid1, 0.95 * pixel), 0.95 * pixel, bare1 * step(1e-6, solid1)) * step(1e-6, blade); // (on bare skin it leaves by its colour alone: narrower it was dots)
	if (!fine && width < least1) {
		float part1 = width / least1; // (the very root stays thin: all in the skin's colour, it was a light tick on the shade under the hair)
		hsF = max(hsF, mix(0.6 - 0.6 * dark1, 0.94, bare1) * (1.0 - part1));
		width = least1 * max(smoothstep(0.0, 0.4, part1), bare1);
	}
	if (!fine) hsF *= 1.0 - blade * dark1; // (beside a face the skin is in the shade: in its colour they were pale dashes on it)
	if (fine && aRoot.w <= 0.0) hsF = max(hsF, blade * (0.35 + 0.45 * max(1.0 - smoothstep(0.0, 0.3, t), smoothstep(0.4, 1.0, t))) * (1.0 - smoothstep(0.0, 0.03, aBlend.x + aBlend.y * t))); // and the short ones of a hairline are pale, most at both ends
#endif
#ifdef HS_FRINGE
	// one ribbon stands for a few hairs: here they are, each as thin as a hair is, parting toward the end. Under a pixel wide it is
	// drawn a pixel wide and covers that much less of it, so it is neither straw nor a row of dots
	bool copy = slot > 1.5; // the very hair, as wide as it is, only soft
	if (!fine && !copy) {
		float turn = 6.2832 * hsHash(slot + 1.0);
		vec3 s1 = normalize(cross(T, up + vec3(1e-4, 2e-4, 0.0))), s2 = cross(T, s1);
		p += (s1 * cos(turn) + s2 * sin(turn)) * hsForm.x * (0.25 + 1.6 * t * t * (1.0 - 0.7 * hsWet)) * (0.4 + 0.6 * hsHash(slot + 5.0)) * (loose ? 4.0 - 3.0 * hsWet : 1.0); // stray hairs fly one by one, not as a string. Wet, none do
		ends = loose ? 1.0 : min(1.0, ends * (mix(1.0, 0.94, max(0.0, hsSoft - 1.0)) + 0.14 * hsHash(slot + 9.0)));
	}
	float solid = width, shows = 1.0 - 0.9 * hsF;
	if (near1) { // dry, see-through is enough: thinned and paled as the solid ones are too, the forehead was bare
		float dry1 = 1.0 - smoothstep(0.0, 0.3, hsWet);
		solid = mix(solid, 1.6 * mix(solid, solid1 * smoothstep(0.0, 0.14, gone / hsTall), 0.65), dry1);
		shows = mix(shows, 1.0 - 0.4 * hsF, dry1);
	}
	float thick = hsForm.x * (fine ? 0.6 HS_S(+ sleek * (0.3 - 0.22 * aGuide.w)) : 0.34) * mix(1.0, 0.45, smoothstep(ends * 0.7, ends, t));
	width = 2.0 * max(thick, pixel); // it fades out to both sides, so this wide it covers as much as before
	hsC = clamp(2.0 * thick / width, 0.0, 1.0) * (fine ? smoothstep(0.0, 0.3, t) : 1.0) * stay * (1.0 - smoothstep(ends * 0.96, ends, t)) HS_S(* topped); // short: a long faint end takes the colour of what is behind it
	if (!fine && !loose && !(copy && whole1st)) hsC *= smoothstep(piece, piece + 0.15 * hsView.y, float(k)); // it comes out of the coat
	if (copy) {
		width = 2.0 * max(solid, pixel);
		if (near1) handed *= 1.0 - smoothstep(0.34, 0.46, along1);
		if (near1 && along1 > 0.5) width = 0.0;
		hsC = 2.0 * solid / max(width, 1e-6) * shows * handed * (whole1st ? 1.0 : smoothstep(piece, piece + 0.15 * hsView.y, float(k)));
		if (first || handed <= 0.0) hsGone = true;
	}
	hsF = 0.0; // the skin shows through by itself
#else
	if (hsSoft > 0.5 && (fine || loose)) hsGone = true;
	if (!first && handed > 0.0) {
		if (near1) width *= handed > 0.5 ? smoothstep(0.3, 0.41, along1) : 1.0;
		else if (whole1st) hsGone = hsGone || handed > 0.5;
		else if (float(k) > mix(1.01, 0.7, handed) * hsView.y) width = 0.0;
	}
	// whatever made it thinner than a pixel (a root, a hairline): with four samples that is a row of dots. It stays a pixel and a half wide (at one pixel a flat-lying hair was still a
	// row of dashes) and goes over into the skin
	// (only dry and where skin is under it: on wet hair and over the hair itself the same rule was pale wires and stray hairs. Its very last bit still ends in a point;
	// only a loose hair thins out sooner, or the flyaways over a head are wires. A hairline strand is 0.13 pixel wide all along: thinned from 0.3 on it stayed dots)
	float line1 = (1.0 - smoothstep(0.8, 1.0, edge)) * (1.0 - smoothstep(0.0, 0.3, hsWet));
#ifdef HS_APART
	line1 = 0.0; // not on a phone: its hairs are wider on screen, and any floor (the first one, 0.95 of a pixel, too) was pale blades at its hairline
#endif
	if (!isOrthographic && hsView.x > 0.0 && line1 > 0.0 && width > 0.0 && width < 0.95 * pixel) {
		float least2 = mix(width, pixel * mix(mix(0.95, 1.5, (1.0 - smoothstep(0.3, 0.8, edge)) * smoothstep(0.25, 0.5, px)), 0.95, smoothstep(0.5, 0.95, width / pixel)) * smoothstep(0.0, loose ? 0.3 : mix(0.3, 0.05, smoothstep(0.25, 0.5, px)), width / pixel), line1);
		hsF = max(hsF, 0.9 * (1.0 - width / max(least2, 1e-6)));
		width = max(width, least2);
	}
#if ! defined( HS_APART ) && defined( HS_SEEN )
	// the same over the crown and where it hangs, with hair under it: a pixel wide, it goes over into the dark of what lies there
	if (!fine && !loose && !isOrthographic && hsView.x > 0.0 && width > 0.0 && width < 0.95 * pixel) {
		float over1 = max(aGuide.w, 0.8 * smoothstep(0.25, 0.5, t)) * smoothstep(0.98, 1.0, edge) * (1.0 - firm) * (1.0 - smoothstep(0.0, 0.3, hsWet)), least3 = mix(width, 0.95 * pixel * smoothstep(0.0, 0.3, width / pixel), over1);
		hsFaint = over1 * (1.0 - width / max(least3, 1e-6));
		width = max(width, least3);
	}
#endif
	if (near1) hsF *= 1.0 - smoothstep(0.27, 0.4, along1); // further on there is hair behind it: in the skin's colour it was a grey streak through coloured hair
#endif
	// the line and its sheen are a sixth of their lock wide, 2.5 to 7 pixels, thinner to both ends. A short one is thinner: on a forehead it was a stub
	float gain = 1.0;
	if (carry > 0.0) {
		float broad = hsThread > 1.5 ? 0.0 : 1.0 - hsGlint; // (hsLock)
		float line = clamp(0.36 * (1.0 + 1.2 * broad) * hsLockWide * length(M[0]) * max(0.3, 1.0 - pull) * scale / far, 2.5, 7.0 + 9.0 * broad) * mix(0.4, 1.0, smoothstep(0.15, 0.5, reach / hsTall)) * (1.0 - 0.5 * curly * (1.0 - broad)) * (1.0 - hsClump * (0.25 + 0.15 * other)) * mix(1.0, 0.9 + 0.7 * fract(aRand.y * 5.31), hsClump) * (1.0 - broad * (0.45 * fract(aRand.y * 23.7) + 0.15 * sin(t * 14.0 + 40.0 * aRand.y))), runs = mix(smoothstep(0.02, 0.35, t) * (1.0 - smoothstep(mix(0.4, 0.2, broad), 0.97, t / ends)), smoothstep(0.02, 0.2, t) * (1.0 - smoothstep(mix(0.3, 0.8, step(0.55, fract(aRand.y * 41.3))), mix(mix(0.5, 0.9, fract(aRand.y * 41.3) / 0.55), 1.0, step(0.55, fract(aRand.y * 41.3))), t / ends)), hsClump); // (a wide one gets thin over most of its way: it ended square)
		if (hsThread > 0.5) { // never under two pixels where it shines, there it broke into dots: what it gains in width it gives up in light. Where its light has gone it may be thin: wide to the very tip, wet ends flickered
			float least = mix(2.0, 0.4, smoothstep(mix(0.55, 0.85, hsClump), mix(0.95, 1.0, hsClump), t / ends));
			gain = min(1.0, line * runs / least) * mix(1.6, 0.75, smoothstep(0.25, 0.7, reach / hsTall)); // a crop and spikes were matte, strands beside a face wires
			gain *= mix(1.0, 0.85 * smoothstep(0.15, 0.4, t / ends), rim); // a lone hair at a short cut's hairline turns over as it comes up: lit there it was a bright hook on the forehead
			line = max(least, line * runs);
		} else line *= max(0.08, runs);
		width = mix(width, line * pixel * (t > ends + 1e-3 ? 0.0 : 1.0), carry);
	}
	if (hsClump > 0.0 && !fine && !bed && abs(texelFetch(hsTex, ivec2(last + 1, g0), 0).w - hsGuide.x) > 0.5) width *= 1.0 - (first ? 0.8 : 0.6) * hsClump * (1.0 - joined) * smoothstep(0.3, 0.6, t); // a lock that joined no clump runs out thin: alone it hung there like a cable
	// near its root a hair lies flatter than it is drawn wide: half of it would be under the skin, and dashes left of it
	hsP = p + side * position.x * width + up * width * 0.55 * (1.0 - smoothstep(0.1, 0.4, t) * (1.0 - stubble));
#if ! defined( HS_APART ) && defined( HS_SEEN )
	// (in the picture, not in its shadow) dry, the wide lowest hairs only fill the gaps: a little further from the eye, on the very same spot of the picture, the fine ones win
	// from the root on. Level with them they came through where the hair bends down, as blunt dashes
	// (on the head itself only a little: further back it went into the head, and the dark scalp stood in slits between the locks)
	if (bed) hsP -= toEye / far * mix(0.012, 0.06, smoothstep(0.3, 0.55, t * reach / hsTall)) * hsTall * (1.0 - firm) * (1.0 - clipped) * (1.0 - hsWet) * smoothstep(0.02, 0.1, t);
#endif
#ifdef HS_APART
	// two flat ones side by side go through each other straight across, and the one that comes out had a square end: each turned a little its own way, it comes out as a long point
	if (!fine) hsP += toEye / far * position.x * width * blade * 2.4 * (fract(aRand.y * 37.1 + aRand.z * 13.3) - 0.5);
#endif
	// the locks of the crown lie over the next layer, each by its own amount: all under it, they ended at one height like a cut
	if (!fine && !bed && !first) hsP += toEye / far * hsFalls * mix(0.1, 0.15, hsWet) * step(0.001, hsNearer) * hsTall * smoothstep(0.1, 0.6, up.y) * smoothstep(0.0, 0.4, dot(normalize(p - hsRound.xyz + vec3(1e-6)), toEye / far)) * smoothstep(0.08, 0.3, t) * (0.25 + 0.75 * fract(aRand.y * 61.7));
	if (first) hsP += toEye / far * hsClump * ((mix(0.034, 0.018, smoothstep(-0.15, 0.25, dot(normalize(p - hsRound.xyz + vec3(1e-6)), normalize(M * hsAhead)))) + hsNearer * smoothstep(0.0, 0.4, dot(normalize(p - hsRound.xyz + vec3(1e-6)), toEye / far)) * smoothstep(0.08, 0.3, t) * (0.25 + 0.75 * fract(aRand.y * 61.7))) * hsTall * smoothstep(0.02, 0.2, t) + position.x * width * 5.0 * (fract(aRand.y * 17.3) > 0.5 ? 1.0 : -1.0) * (0.5 + 0.5 * fract(aRand.y * 9.7))); // the bright line of a clump, on the same spot of the picture but before its neighbours: where one crossed it, it was cut off square
	if (hsThread > 2.5) hsP += normalize(p - hsRound.xyz + up * 1e-4) * hsTall * 0.007 * hsWet * smoothstep(0.0, fine ? 0.5 : 0.15, t); // a soaked crop lies on the skin, not half in it: that was broken black pieces
	hsP += up * atLine * 0.003 * hsTall * (1.0 - smoothstep(0.05, 0.3, t)); // at a parting it comes right out of the skin: lying in it, soaked, it was dashes
	// where it comes up it leans out of the head: lit like that, every root glints by itself
	hsT = normalize(T - up * dot(T, up) * (1.0 - smoothstep(0.1, 0.5, t)) * (1.0 - smoothstep(0.6, 0.9, dot(T, up))));
	// round the head, and soaked or in a spike, round its own lock
	if (fine) lock = vec3(0.0);
	// Where this EDGE of the hair lies ACROSS its lock, -1..1: one number, so hairs side by side agree on where the lock's line is. Only
	// sideways: how far up or down the lock a hair is rooted says nothing, and the way out at its root is anything for hair that hangs down
	hsX = fine ? 0.0 : -0.95 * dot(lock, aside) / (hsLockWide * length(M[0]));
	// joined, locks have one line between them: it goes by where a hair IS there, or hairs of two locks that cross would cut it
	hsX = mix(hsX, clamp(beside / (hsLockWide * length(M[0]) * max(0.3, 1.0 - pull) + between), -0.95, 0.95), joined);
#ifdef HS_ROUND
	hsX += dot(side, normalize(cross(T, p - hsRound.xyz) + vec3(1e-6))) * position.x * width / (hsLockWide * length(M[0]) * max(0.2, 1.0 - pull) + width);
#endif
	hsX = mix(clamp(hsX, -0.95, 0.95), carryAt, carry);
	hsCarry = first ? 1.02 + 0.98 * carry * gain * (1.0 - mix(0.75, 1.0, hsClump) * other) * (abs(texelFetch(hsTex, ivec2(last + 1, g0), 0).w - hsGuide.x) > 0.5 ? 1.0 - 0.5 * hsClump : 1.0) : 1.0 - 0.7 * smoothstep(0.3, 0.7, soak);
	// no shine on what hangs in front, beside the face: a strand alone there was a white string. (Asked here, not at every pixel: a phone pays for that)
	if (hsGlint * hsWet > 0.0 && hsThread < 1.5) {
		vec3 out1 = normalize(p - hsRound.xyz + vec3(1e-6));
		float front = hsGlint * smoothstep(0.12, 0.42, dot(out1, normalize(M * hsAhead))) * (1.0 - smoothstep(0.85, 0.97, dot(out1, normalize(M * hsUpward))));
		hsCarry = first ? 1.001 + (hsCarry - 1.001) * (1.0 - hsGlint * front) : hsCarry * (1.0 - front);
	}
	hsLockPx = hsLockWide * length(M[0]) * max(0.3, 1.0 - pull) * scale / far;
	hsLong = mix(0.35, 1.0, smoothstep(0.1, 0.65, reach / hsTall));
	hsLong = mix(hsLong, 0.85, 0.8 * smoothstep(0.3, 0.7, soak) * (1.0 - smoothstep(0.3, 0.5, reach / hsTall))) * (fine ? -1.0 : 1.0); // a soaked crop's locks had a third of the shine and more pigment: near black, no lock had a side
	hsLong = mix(hsLong, 1.0, 0.7 * carry * smoothstep(5.0, 16.0, hsLockPx)); // short locks have a line too, spikes and a crop were matte. Not from afar: there it sparkles
	// hsLong under 0: the short fine hairs of a parting are in no lock and take no line, it made pale flecks on the skin
	hsN = normalize(up * 1.15 - T * dot(up, T) * 0.6 - normalize(lock + up * 1e-5) * max(0.7 * hsWet * smoothstep(0.1, 0.5, t), 0.8 * firm * smoothstep(0.1, 0.5, t)) * min(1.0, 0.3 * reach / max(length(lock), 1e-5)));
	if (!fine) hsN = normalize(hsN + vec3(0.0, 1.0, 0.0) * hsFalls * smoothstep(0.1, 0.35, t) * (1.0 - smoothstep(0.4, 0.7, t)) * (0.8 * (aRand.y - 0.5) + 0.3));
	// new hair at a crown comes up among the old: it is told apart only further down
	float under = fine ? 0.75 + 0.15 * aRoot.w - 0.45 * hsWet HS_S(+ 0.25 * sleek * (1.0 - smoothstep(0.1, 0.8, aGuide.w))) : mix(mix(0.75, 0.34 + 0.36 * aRand.w, edge), bed ? mix(0.3, 0.7, clipped) : clamp(high * 0.85 + 0.2 * shown, 0.0, 1.0), smoothstep(0.05, 0.45, shown));
	// on the crown of dry short hair every root lies between the ends of others: dark, they cut the hair into shingles
	float among = 0.95 * crown;
	if (!fine) under = min(clamp(mix(under, 0.7, among) * hsShapeShade(t, firm), 0.0, 1.0), mix(mix(0.36, 0.7, among), 1.0, rise)); // 0.36: as dark as the scalp it comes from
#if ! defined( HS_APART ) && defined( HS_SEEN )
	if (bed) under = max(under, 0.55 * aGuide.w * (1.0 - hsWet) * (1.0 - firm) * smoothstep(0.02, 0.15, t)); // dry, the lowest hair of the crown is dark brown: black, it was a net of stitches between the locks
#endif
	under = max(under, mix(0.7, 0.7, hsClump) * veil);
	if (!fine) under = max(under, hsClump * mix(0.42, 0.68, smoothstep(0.35, 0.65, t)) * smoothstep(0.15, 0.4, t));
	// seen from inside, below a chin, the curtain is all there is: a little lighter and darker from lock to lock, or it is one flat sheet
	if (bed) under = mix(under, 0.4 + 0.5 * fract(float(g0) * 0.618 + aRand.y * 0.25), hsClump * veil * smoothstep(0.0, 0.4, -dot(up, toEye / far)));
	if (!fine && !bed) under = mix(under, 0.35 + 0.65 * fract(texelFetch(hsTex, ivec2(last + 1, g0), 0).w * 0.618 + 0.1), 0.7 * hsClump * joined); // and no two clumps are as dark // no hair of a clump is a drawn black line // the curtain behind soaked locks is dark hair, not a black slit
	if (!fine) under = max(under, (1.0 - hsWet) * (1.0 - firm) * smoothstep(0.35, 0.9, aRoot.w)); // short hair at a nape has nothing over it that shades it: it was a dark belt
	HS_S(if (!fine) under *= 1.0 - 0.32 * back1 * smoothstep(0.34, 0.54, dot(hsBelow.xyz, p) + hsBelow.w);) // as light as the short ones where it ends among them
	under *= 1.0 - 0.6 * hsFaint;
	hsK = vec4(shown, position.x * 2.0, under, mix(px / sqrt(keep), width / pixel, hsThread > 0.5 ? carry : 0.0));
#ifdef HS_FEW
	if (fine && aRoot.w > 0.0) hsK.z *= mix(0.62, 1.0, smoothstep(0.05, 0.5, aGuide.w)); // right under the long ends they are in their shade: lit in full they were bright flecks
#endif
}
`;

const COUNT_VERTEX = /* glsl */ `
uniform highp sampler3D hsCount; // two grids one behind the other: the ways out along + and along -
#ifdef HS_TWO
uniform highp sampler3D hsCountB; // two counts in turn, each in its own box: the hair goes from one to the other
uniform mat4 hsCountAtB;
uniform float hsGoes; // how much of the first
uniform highp sampler3D hsLit; // the hairs toward the two strongest lights, as head and hair are now
uniform mat4 hsLitAt;
#endif
uniform mat4 hsCountAt;
uniform vec4 hsRound; // the ball that holds the hair
centroid varying vec4 vHsUp;
centroid varying vec4 vHsDown;
void hsCounted(vec3 p, vec3 away) {
	// asked a little outside: a cell is thicker than the outermost hairs, and they would lie in their own shade without any shine
	vec4 from = vec4(p + away * hsRound.w * 1.2 / float(textureSize(hsCount, 0).x), 1.0);
	vec3 q = (hsCountAt * from).xyz;
	float edge = 1.0 / float(textureSize(hsCount, 0).z);
	q.z = clamp(q.z * 0.5, edge * 0.5, 0.5 - edge * 0.5);
	vHsUp = texture(hsCount, q);
	vHsDown = texture(hsCount, q + vec3(0.0, 0.0, 0.5));
#ifdef HS_TWO
	q = (hsCountAtB * from).xyz;
	q.z = clamp(q.z * 0.5, edge * 0.5, 0.5 - edge * 0.5);
	vHsUp = mix(texture(hsCountB, q), vHsUp, hsGoes);
	vHsDown = mix(texture(hsCountB, q + vec3(0.0, 0.0, 0.5)), vHsDown, hsGoes);
	vec2 lit = texture(hsLit, (hsLitAt * from).xyz).rg;
	vHsUp.w = lit.x;
	vHsDown.w = lit.y;
#endif
}
// How much of the sky a hair mirrors. Which way is out it takes from where it is now, not from its root: a hair from the crown and one from further
// down hang side by side, and with their roots' own ways the bright one ended on the dark one in teeth
// And once more further down, broad and soft: by how high it is there, not by how far along the hair (long and short ones hang side by side), each
// lock at its own height and as strong as it likes
float hsSkyAt(vec3 p, vec3 T, vec3 root, float t, float lock, float hanging) {
	vec3 V = normalize(cameraPosition - p), out3 = normalize((p - hsRound.xyz) * vec3(1.0, 0.5, 1.0) + vec3(0.0, 1e-4, 0.0));
	out3 = normalize(mix(root, out3, 0.85 * smoothstep(0.15, 0.5, t)) + vec3(0.0, 1e-4, 0.0));
	vec3 N = normalize(mix(normalize(V - T * dot(V, T) + out3 * 1e-3), out3, 0.4));
	float low = (p.y - hsRound.y) / hsRound.w + 0.2 + 0.3 * (lock - 0.5), hangs = smoothstep(0.2, 0.45, t) * mix(0.06, 1.0, smoothstep(0.4, 0.8, hanging)); // (a crop has little of it: its tufts would shine like shingles)
	return (0.5 + 3.0 * smoothstep(-0.9, 0.7, reflect(-V, N).y)) * (1.0 + 10.0 * (0.45 + 0.55 * fract(lock * 7.31)) * exp(-low * low / 0.075) * hangs);
}
// from p toward a light, to where the hair ends
vec4 hsPast(vec3 p, vec3 way, float most) {
	vec3 o = p - hsRound.xyz;
	float b = dot(o, way);
	return vec4(p + way * min(most, max(0.0, sqrt(max(0.0, b * b - dot(o, o) + hsRound.w * hsRound.w)) - b)), 1.0);
}
#if defined( USE_SHADOWMAP ) && NUM_SUN_LIGHT_SHADOWS > 0
	uniform mat4 sunShadowMatrix[ NUM_SUN_LIGHT_SHADOWS * 2 ]; // three declares it for the fragment only; two cascades a sun
#endif
#ifdef USE_REVERSED_DEPTH_BUFFER
	#define HS_AWAY 1.0
#else
	#define HS_AWAY -1.0
#endif
#define HS_TO_LIGHT(m) (HS_AWAY * normalize(vec3(m[0][2], m[1][2], m[2][2])))
`;

/** The count already holds the hair and the head in the way. The scene's shadow is asked where the hair ends, so it adds other things
 * only: asked at the hair, its own mass would count twice, and in blocks. (A spot light's still is: its place is not known here.) */
const pastTheHair = () => {
	const now = 'shadowWorldPosition = worldPosition + vec4( shadowWorldNormal * ';
	const parts = [
		['vSunShadowWorldPosition = vec4( worldPosition.xyz, - mvPosition.z );', 'vSunShadowWorldPosition = vec4( hsPast( hsP, HS_TO_LIGHT( sunShadowMatrix[ 0 ] ), 1e6 ).xyz, - mvPosition.z );'],
		[now + 'directionalLightShadows[ i ].shadowNormalBias, 0 );', 'shadowWorldPosition = hsPast( hsP, HS_TO_LIGHT( directionalShadowMatrix[ i ] ), 1e6 );'],
		[now + 'pointLightShadows[ i ].shadowNormalBias, 0 );', 'shadowWorldPosition = hsPast( hsP, normalize( - pointShadowMatrix[ i ][ 3 ].xyz - hsP ), 0.9 * length( pointShadowMatrix[ i ][ 3 ].xyz + hsP ) );']
	];
	let s = ShaderChunk.shadowmap_vertex;
	for (const [a, b] of parts) s = s.replace(a, b);
	return s;
};

/** The way of a hair that its shine goes by, on a computer. At the back of the crown the hair bends down within a few pixels, on every hair at the same
 * height, and the narrow shine stopped there in one ragged line. Dry, the shine goes by the way over a longer stretch, and each lock looks a little
 * further up or down than the next: the band runs out softly, at another height lock by lock. The waves of the hair stay */
const EASED = /* glsl */ `
#define HS_EASE_ROWS 5
vec3 hsEased(vec3 T) {
	if (hsGone || aBlend.z < -0.5 || hsWet > 0.99) return T;
	int last = int(hsView.y + 0.5), k = clamp(hsAtRow, 1, last - 1), c = clamp(k + int(floor(aRand.y * 3.0)) - 1, 1, last - 1);
	vec3 here = hsCell(k + 1, hsGuide.x) - hsCell(k - 1, hsGuide.x), wide = hsCell(min(c + HS_EASE_ROWS, last), hsGuide.x) - hsCell(max(c - HS_EASE_ROWS, 0), hsGuide.x);
	return normalize(T + (normalize(wide + vec3(1e-6)) - normalize(here + vec3(1e-6))) * (1.0 - hsWet));
}
`;

/** @param {string} source a physical (or depth) vertex shader @param {boolean} lit
 * @param {string} [body] how one hair bends (its own attributes and hsStrand()); fur has another one (fur/furShader.js)
 * @param {boolean} [fringe] the soft hairs drawn over the coat (hairFringe.js)
 * @param {boolean} [dry] for strandFragment's `dry`: the same values, packed
 * @param {boolean} [sleek] a crop: dry, its back lies down and fades into the nape
 * @param {boolean} [few] a phone's: soaked, a crop's nape is painted on the skin and its short hairs go */
export function strandVertex(source, lit, body = STRAND_VERTEX, fringe = false, dry = false, sleek = false, few = false) {
	const counted = lit && body === STRAND_VERTEX, eased = counted && !few && !dry;
	// hsF (how much of a hair is the skin under it) stays 0 for a body that does not set it (fur)
	const vary = (lit ? '#define HS_SEEN\n' : '') + (sleek ? '#define HS_SLEEK\n' + (few ? '#define HS_FEW\n' : '') : '') + (few ? '#define HS_APART\n' : '') + (dry ? DRY_VARY + 'centroid varying vec4 vHsK;\n#define HS_ROUND\n' : (lit ? 'centroid varying vec3 vHsT;\ncentroid varying vec3 vHsN;\ncentroid varying vec4 vHsK;\ncentroid varying vec4 vHsR;\ncentroid varying float vHsF;\n' : '') + (counted ? '#define HS_ROUND\ncentroid varying vec4 vHsL;\ncentroid varying float vHsSky;\n' : '')) + 'float hsF = 0.0;\n' + (fringe ? '#define HS_FRINGE\ncentroid varying float vHsC;\n' : '');
	let s = source.replace('#include <common>', () => '#include <common>\n' + vary + (counted ? HAND_VARY + COUNT_VERTEX : '') + body + (eased ? EASED : '') + (counted ? MAP_READ + MAP_STRAND : '')).replace('#include <begin_vertex>', 'vec3 transformed = hsP;');
	if (lit)
		s = s
			.replace('#include <beginnormal_vertex>', 'hsStrand();\nvec3 objectNormal = hsN;')
			.replace('#include <project_vertex>', '#include <project_vertex>\nif (hsGone) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);\nvHsT = (viewMatrix * vec4(' + (eased ? 'hsEased(hsT)' : 'hsT') + ', 0.0)).xyz;\nvHsN = (viewMatrix * vec4(hsN, 0.0)).xyz;\nvHsK = hsK;\n' + (dry ? 'vHsP = vec4(aRand.xyz, hsLong);' : 'vHsR = aRand;') + '\nvHsF = hsF;' + (counted ? (dry ? '' : '\nvHsL = vec4(hsX, hsLong, hsLockPx, hsCarry);') + '\nhsCounted(hsP, hsN);\nvHsSky = hsSkyAt(hsP, normalize(hsT), normalize(hsN), hsK.x, aRand.y, abs(hsLong));' + handOut('hsHand(hsK.x, 1.0 - smoothstep(0.4, 0.75, abs(hsLong)), aBlend.z < -0.5 && aRoot.w <= 0.0)') : '') + (fringe ? '\nvHsC = hsC;' : ''))
			// a shadow is looked up a little off the head: hair would speckle itself, its own depth is hsK.z
			.replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\n#if defined( USE_SHADOWMAP ) || NUM_SPOT_LIGHT_COORDS > 0\n\tworldPosition.xyz += normalize(hsN) * (hsForm.y + hsForm.x * 20.0);' + (body === STRAND_VERTEX ? ' // soaked, locks lie on each other: twice that\n\tworldPosition.xyz += normalize(hsN) * (hsForm.y + hsForm.x * 20.0) * hsWet;' : '') + '\n#endif');
	else s = s.replace('void main() {', 'void main() {\n\thsStrand();').replace('#include <project_vertex>', '#include <project_vertex>\nif (hsGone) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);');
	return counted ? s.replace('#include <shadowmap_vertex>', pastTheHair) : s;
}

/* ---- a phone's hair ----
 * On a phone a head of hair is a few pixels to a hair, and each of them paid for the whole colour. Nearly all of it is the same from one side of a hair to the
 * other: so here the corners work it out, with the very same lines, and a pixel is left with one light: the strongest in full, the others plainly. */

/** what the corners hand on */
const PHONE_VARY = /* glsl */ `
centroid varying vec4 vPa; // the way of the hair, how much it shines
centroid varying vec4 vPb; // out of the head, how wide its shine is
centroid varying vec4 vPc; // its colour, how far its shine is tilted
centroid varying vec4 vPd; // across; of the strongest light: what comes straight to it, what comes at all; how much of the sky's
centroid varying vec2 vPg; // how much of its shine, and of the light a picture of the sky gives
#ifdef HS_PHONE_WET
centroid varying vec4 vPe; // out of its lock, how much of the lock's line in the sun (under 0: this hair carries it)
centroid varying vec3 vPf; // how narrow that is, how wet, how much of the line the sky makes
#endif
`;

const BENT = '	float reach = length(hsPoint(min(1, last)) - start)';
/** A soaked crop's locks lie on each other, half its hairs are never seen (hsStrand, `behind`). The same half, asked before it is bent: it costs nothing then */
const UNSEEN = /* glsl */ `	if (!fine && hsThread > 2.5 && hsWet > 0.0) {
		float back2 = 1.0 - smoothstep(-0.35, 0.1, dot(normalize(start - hsRound.xyz), hsFace));
		bool first2 = dot(aLock.xyz, aLock.xyz) < 1e-12 && hsWet > 0.3, bed2 = aRand.w < 0.3 && edge > 0.85 && !first2;
		if (fract(aRand.x * 13.7 + aRand.z * 5.3) < (bed2 ? 0.6 : 0.55) * hsWet * (1.0 - back2 * max(smoothstep(0.05, 0.35, aRoot.w), 0.6 * sin(3.14159 * aGuide.w)))) {
			hsGone = true;
			hsP = start;
			hsT = hsN = up;
			hsK = vec4(0.0);
			return;
		}
	}
`;

/** Soaked, hair lies in clumps and most of it is under other hair: a phone draws fewer of a bob's, a long cut's and of curls, a little wider ones, the more the
 * wetter. Each goes by narrowing, asked before it is bent. The hair that carries a lock's line stays, and more of the bed: it keeps the scalp shut.
 * Waves keep the whole bed and more of the rest: with 30 of 100, as the others, the neck showed through them. Tight curls (hsTight) keep 30, wider ones, and it comes slowly from the one to the other */
const FEWER = /* glsl */ `	hsLess = 1.0;
	if (hsWet > 0.8 && (fine ? hsCurls > 0.99 || (hsGlint < 0.01 && aRoot.w <= 0.0) : hsCurls > 0.99 && aRand.x > 0.94 && dot(aLock.xyz, aLock.xyz) >= 1e-12)) { // (strays of soaked curls: none is drawn, so none is bent. Nor a short one: the last few were ticks on a forehead)
		hsGone = true;
		hsP = start;
		hsT = hsN = up;
		hsK = vec4(0.0);
		return;
	}
	if (!fine && hsThread < 1.5 && hsWet > 0.0 && !(dot(aLock.xyz, aLock.xyz) < 1e-12 && hsWet > 0.3)) {
		float much1 = smoothstep(0.4, 1.0, hsWet) * (hsForm.z > 0.0 ? (aRand.w < 0.3 ? (aBlend.z > 0.85 ? 0.45 : 0.84) * hsTight : 0.78 + 0.06 * hsTight) : aRand.w < 0.3 ? 0.45 : 0.79), mine1 = fract(aRand.x * 13.7 + aRand.z * 5.3 + aRand.y * 3.1);
		hsLess = clamp((mine1 - much1 * 1.15) / 0.1 + 1.0 + 0.5 * much1, 0.0, 1.0);
		if (hsLess <= 0.0) {
			hsGone = true;
			hsP = start;
			hsT = hsN = up;
			hsK = vec4(0.0);
			return;
		}
		hsLess *= 1.0 + (0.45 + 0.25 * hsTight) * smoothstep(0.4, 1.0, hsWet);
	}
`;

/** a pixel's words as a corner's: what was handed on is worked out here, and a name is told once */
const atCorner = (/** @type {string[]} */ ...parts) => {
	const told = new Set();
	return parts.map((s) => s.replace(/centroid varying /g, '').replace(/^uniform .*?(\w+)(\[\d\])?;.*$/gm, (line, name) => (told.has(name) ? '' : (told.add(name), line)))).join('\n');
};

/** curls whose shape is not told of the water; and once their wet ones are there (wetCurls.js), they go hair by hair @param {string} s @param {boolean} go */
const asDry = (s, go) => {
	const same = s.replace('void hsStrand() {', 'void hsStrand() {\n\tconst float hsWet = 0.0, hsSoaked = 0.0, hsSplit = 0.0;');
	return !go ? same : same.replace('#ifdef HS_MORE\nuniform', '#ifndef HS_MORE\nuniform').replace('#ifdef HS_MORE\n\tif (!fine', '\tstay *= 1.0 - clamp(hsMore.y * 6.0 - 5.0 * fract(aRand.x * 17.3 + aRand.z * 9.1), 0.0, 1.0);\n#ifdef HS_MORE\n\tif (!fine');
};
/** a curl that pulls up gets wider: not on a phone, where this alone was 5 % of a head's time. It pulls up all the same */
const WIDER = ' * (1.0 - 3.5 * springs.w)';
/** @param {string} source a physical vertex shader @param {{ wet?: boolean, sleek?: boolean, few?: boolean, same?: boolean }} [o] few: more hairs than it draws dry; same: its shape is not told of the water
 */
export function phoneVertex(source, { wet = false, sleek = false, few = false, same = false } = {}) {
	const own = COUNT_HEAD.replace(/centroid varying vec4 vHs(Up|Down);/g, '').replace(/\bhsFace\b/g, 'hsFaced'); // (the count's own part tells those two; no comment may be asked for here, a build drops them)
	const body = STRAND_BODY.replace('#include <lights_fragment_begin>', '').replace(/\bnormal = /g, 'hsOut1 = ').replace(/\bvViewPosition\b/g, 'hsEye1');
	const head = atCorner(COUNT_VERTEX, ('float hsLess;' + (same ? asDry(STRAND_VERTEX, wet) : STRAND_VERTEX)).replace(WIDER, '').replace(BENT, () => UNSEEN + FEWER + BENT).replace(' * pixel)) * stay;', ' * pixel)) * stay * hsLess;'), HEAD, STRAND_HEAD, own);
	return (
		(sleek ? '#define HS_SLEEK\n#define HS_FEW\n' : '') +
		(wet && few ? '#define HS_MORE\n' : '') +
		(wet && same ? '#define HS_SAME\n' : '') +
		(wet ? '#define HS_PHONE_WET\n' : '') +
		'#define HS_ROUND\n#define HS_APART\n' +
		source
			.replace('#include <common>', () => '#include <common>\nfloat hsF = 0.0;\nuniform vec3 diffuse;\nvec3 hsEye1;\nvec3 hsOut1;\nstruct HsPaint { vec3 diffuseColor; vec3 diffuseContribution; float roughness; } material;\nfloat hrShift, hrWide, hrGloss, hrOpen;\nvec3 hrT;\n' + PHONE_VARY + head + MAP_READ + MAP_STRAND)
			.replace('#include <begin_vertex>', 'vec3 transformed = hsP;')
			.replace('#include <beginnormal_vertex>', 'hsStrand();\nif (hsGone) {\n\tgl_Position = vec4(2.0, 2.0, 2.0, 1.0); // it is not drawn: no light is worked out for it either\n\treturn;\n}\nvec3 objectNormal = hsN;')
			.replace(
				'#include <project_vertex>',
				() => `#include <project_vertex>
{
	hsEye1 = -mvPosition.xyz;
	vHsT = (viewMatrix * vec4(hsT, 0.0)).xyz;
	vHsN = (viewMatrix * vec4(hsN, 0.0)).xyz;
	vHsK = hsK;
	vHsR = aRand;
	vHsF = hsF;
	vHsL = vec4(hsX, hsLong, hsLockPx, hsCarry);
	hsCounted(hsP, hsN);
	vHsSky = hsSkyAt(hsP, normalize(hsT), normalize(hsN), hsK.x, aRand.y, abs(hsLong));
	material.diffuseColor = hmOn(diffuse, hsHand(hsK.x, 1.0 - smoothstep(0.4, 0.75, abs(hsLong)), aBlend.z < -0.5 && aRoot.w <= 0.0));
	${body}
	// the strongest light has a count of its own; without one, as from above
	float hits = hsOwn(mix(hsMix(hsCountTurn * vec3(0.0, 1.0, 0.0)), vHsUp.w, hsLight[0].w)) * mix(0.65 + 0.7 * vHsR.y, 1.0, hrWet);
	float clear = hsGaps(vec3(hits)).x;
	// (soaked, a dark head was black here: a strong PC's picture lays a little light over all that is dark, a phone's does not)
	// (and wet curls that hang in the shade of the others beside a face were black flaps)
	float shaded = hsThread < 1.5 ? 0.18 * (1.0 - hsGlint) * (1.0 - clear) : 0.0;
	vec3 paint = pow(max(material.diffuseColor, vec3(1e-3)), vec3(1.0 - (0.2 + shaded) * hrWet));
	vec3 all = clear + 0.7 * max(hsGaps(hits * (1.0 - hsPass)) - clear, 0.0);
	// the sky's light, that goes from hair to hair as well: the outer ones are lighter than their paint
	float around = hsHits(hsOut1), above = exp(-0.5 * around);
	vec3 round1 = paint * hsGaps(0.5 * around * (1.0 - hsPass)) * mix(0.6, 1.0, exp(-0.3 * around)), sky = paint
		+ max(hsPigment(paint, mix(0.8, 0.45, smoothstep(0.25, 0.95, vHsK.z) * (1.0 - 0.6 * smoothstep(0.7, 1.0, vHsK.x)) * (1.0 - hrWet) * (1.0 - vHsF))) - paint, vec3(0.0)) * exp(-0.3 * around);
	// the side away from the light was one dark sheet with a hard edge: the sky reaches it better, and each lock has a tone of its own
	// (not on short hairs: a crop's fade got a band by it; and little on curls: they are deep by that shade)
#ifdef HS_FEW
#define HS_LIT 0.5 // (over a crop's clipped sides the lit hair would stop at a line)
#else
#define HS_LIT 1.0
#endif
	float shady = (1.0 - clear) * (1.0 - hrWet) * (1.0 - vHsF) * step(-0.5, aBlend.z) * HS_LIT * (1.0 - 0.75 * smoothstep(0.02, 0.05, hsForm.z / hsTall)), tone1 = mix(1.0, 0.82 + 0.4 * fract(aGuide.x * 0.618 + 0.31), (1.0 - hrWet) * step(-0.5, aBlend.z));
	sky *= (1.0 + 0.6 * shady) * tone1; round1 *= (1.0 + 0.6 * shady) * tone1;
	const vec3 grey = vec3(0.3, 0.59, 0.11);
	vPa = vec4(hrT, hrGloss);
	vPb = vec4(hsOut1, hrWide);
	vPc = vec4(paint, hrShift);
	vPd = vec4(vHsK.y, clear, dot(all * paint, grey) / dot(paint, grey), dot(sky, grey) / dot(paint, grey));
	vPg = vec2(above * min(hrGloss, 2.0) * 0.3 * (1.0 + 2.0 * hrWet + 1.2 * shady) * mix(vHsSky, 1.0, hrWet), dot(round1, grey) / dot(paint, grey));
#ifdef HS_PHONE_WET
	vHsK.y = 0.0; // the middle of the hair that carries the line: it is soft to its sides in the pixel
	hsShare = 0.0;
	#ifndef HS_SAME
	if (hrWet > 0.0) hsLock();
	if (hsThread < 1.5) hsShare *= mix(0.65, 1.0, hsGlint); // (its few hairs are wide: at full strength the broad shine of a lock was a pale cord)
	// one line to a place: the sun's, and the sky's where no sun is or the head turns away from it. Without that the back of a soaked brown head was black
	vec3 main1 = mat3(viewMatrix) * (hsLight[0].xyz * hsCountTurn);
	float turned = max(1.0 - hsSunny, 1.0 - smoothstep(-0.1, 0.4, dot(hsAway, main1))), sunLine = max(hsSunny - 1.0, 0.0) * hsShare * (vHsL.w > 1.0 ? 0.45 : 0.2) * hsGaps(vec3(0.45 * vHsUp.w)).x;
	float skyLine = clamp(turned, 0.0, 1.0) * hsShare * (vHsL.w > 1.0 ? 1.1 : 1.4 * mix(1.0, 2.2, clamp(hsThread - 2.0, 0.0, 1.0))) * hsGaps(vec3(0.1 * hsMix(hsCountTurn * (normalize(viewMatrix[1].xyz + 0.9 * hsAway) * mat3(viewMatrix))))).x;
	vPe = vec4(hsRound1, (vHsL.w > 1.0 ? -1.0 : 1.0) * max(sunLine, 1e-5));
	vPf = vec3(hsNarrow, hrWet, skyLine);
	#else
	// curls that stay as they are have the soft shine of all hair and no line, which was a pale wire on each; and less of the sky, which made every hair grey
	vPg.x *= 1.0 - 0.45 * hrWet;
	vPa.w *= 1.0 + 6.5 * hrWet; // water: the same shine, stronger and narrower, on darker hair
	vPb.w *= 1.0 - 0.3 * hrWet;
	vPc.rgb *= 1.0 - 0.28 * hrWet;
	vPe = vec4(hsRound1, 0.0);
	vPf = vec3(1.0, hrWet, 0.0);
	#endif
#endif
}`
			)
			.replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\n#if defined( USE_SHADOWMAP ) || NUM_SPOT_LIGHT_COORDS > 0\n\tworldPosition.xyz += normalize(hsN) * (hsForm.y + hsForm.x * 20.0) * (1.0 + hsWet);\n#endif')
			.replace('#include <shadowmap_vertex>', pastTheHair)
	);
}

/** @param {string} source a physical fragment shader @param {{ wet?: boolean }} [o] */
export function phoneFragment(source, { wet = false } = {}) {
	return (
		(wet ? '#define HS_PHONE_WET\n' : '') +
		'uniform vec4 hrB;\nuniform vec3 hsFine;\nuniform vec3 hrTint;\nuniform mat3 hsCountTurn;\nuniform vec4 hsLight[2];\nuniform float hsSunny;\n' +
		PHONE_VARY +
		source.replace('#include <lights_physical_pars_fragment>', () => PHONE_PARS).replace(
			'#include <lights_fragment_begin>',
			() => `
	normal = normalize(vPb.xyz);
	hrT = normalize(vPa.xyz);
	hrMain = hsLight[0].w > 0.0 ? mat3(viewMatrix) * (hsLight[0].xyz * hsCountTurn) : vec3(0.0);
	material.diffuseColor = max(vPc.rgb, vec3(1e-3));
	#ifdef USE_MAP
		material.diffuseColor *= diffuseColor.rgb / max(diffuse, vec3(1e-3)); // the picture its head wears
	#endif
	material.diffuseContribution = material.diffuseColor;
	material.roughness = clamp(sqrt(max(vPb.w, 1e-4)), 0.15, 1.0);
	{
		// from near a wide hair is three or six that lie side by side: as one it was a flat blade
		float w1 = 2.0 / max(fwidth(vPd.x), 1e-3), much1 = smoothstep(4.0, 8.0, w1) * (1.0 - HR_WET) * (1.0 - hsFine.z);
		if (much1 > 0.0) {
			float at1 = vPd.x * 3.1416, seed1 = vPc.w * 150.0;
			hrPart = 1.0 + much1 * (0.26 * mix(cos(at1 * 1.5 + seed1), cos(at1 * 3.1 + seed1), smoothstep(10.0, 16.0, w1)) + 0.14 * cos(at1 * 2.3 - seed1) - 0.06);
			material.diffuseColor *= hrPart;
		}
	}
	hrLog = log2(material.diffuseColor);
	hrHue = material.diffuseColor / max(max(material.diffuseColor.r, material.diffuseColor.g), material.diffuseColor.b);
	#ifdef HS_PHONE_WET
	if (hsGlint < 1.0) { // (hsGrain) a phone's wet curls are few and wide hairs: each is many side by side. Its tilt of shine is its own, and so are its strands
		float own1 = 60.0 * vPc.w;
		hrGrain = (1.0 - hsGlint) * (1.0 - smoothstep(0.18, 0.4, fwidth(vPd.x))) * (0.6 * sin((vPd.x + 0.16 * sin(4.0 * vPd.x + own1)) * 13.0 + 3.0 * own1) + 0.4 * sin(vPd.x * 7.3 + 5.0 * own1));
		material.diffuseColor *= 1.0 + 0.42 * HR_WET * hrGrain;
		material.diffuseContribution = material.diffuseColor;
	}
	#endif
#include <lights_fragment_begin>
`
		)
	);
}

const PHONE_PARS = /* glsl */ `
#include <lights_physical_pars_fragment>
vec3 hrT, hrMain, hrLog, hrHue;
float hrPart = 1.0;
float hrLobe(float width, float x) {
	return exp(-0.5 * x * x / (width * width)) / (2.5066 * width);
}
float hrFresnel(float c) {
	float q = 1.0 - saturate(c), q2 = q * q;
	return 0.0465 + 0.9535 * q2 * q2 * q;
}
#ifdef HS_PHONE_WET
	#define HR_WET vPf.y
	uniform float hsGlint;
	float hrGrain = 0.0;
	// the one line a soaked lock mirrors
	vec3 hrLine(vec3 to, vec3 V, float much) {
		vec3 h = normalize(to + V);
		float s = dot(h, hrT), y = 1.0 - min(vPd.x * vPd.x, 1.0), faces = saturate(dot(normalize(vPe.xyz + 1e-5), normalize(h - hrT * s)));
		return mix(vec3(1.0), hrHue, 0.5) * much * (vPe.w < 0.0 ? y * y : 1.0) * pow(max(faces, 1e-3), vPf.x) * exp(-1.2 * s * s) * (hrGrain < 0.0 ? 1.0 + 0.85 * hrGrain : 1.0 + 5.0 * hrGrain * hrGrain * hrGrain);
	}
#else
	#define HR_WET 0.0
#endif
void RE_Direct_Phone(const in IncidentLight directLight, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in PhysicalMaterial material, inout ReflectedLight reflectedLight) {
	vec3 L = directLight.direction, V = geometryViewDir;
	float NoL = dot(geometryNormal, L), sL = clamp(dot(hrT, L), -1.0, 1.0), sV = clamp(dot(hrT, V), -1.0, 1.0), s = sL + sV, wide = max(vPb.w, 0.02), shift = vPc.w;
	float wrap = 0.5 * hrB.y * (1.0 - 0.6 * HR_WET), d = mix(saturate((NoL + wrap) / ((1.0 + wrap) * (1.0 + wrap))), 0.5, 0.35);
	float clear = vPd.y, all = vPd.z;
	vec3 spec;
	if (dot(L, hrMain) > 0.94) {
		float cL = sqrt(max(1.0 - sL * sL, 1e-4)), cV = sqrt(max(1.0 - sV * sV, 1e-4)), cosD = max(sqrt(0.5 + 0.5 * saturate(cL * cV + sL * sV)), 0.1);
		float cosPhi = clamp((dot(L, V) - sL * sV) / (cL * cV), -1.0, 1.0), cosHalf = sqrt(0.5 + 0.5 * cosPhi);
		spec = mix(vec3(1.0), hrHue, 0.55 * (1.0 - HR_WET)) * hrLobe(wide, s + 2.0 * shift) * 0.3 * cosHalf * hrFresnel(sqrt(saturate(0.5 + 0.5 * dot(V, L)))) * clear;
		float f = hrFresnel(cosD * 0.5), soft = sqrt(wide * wide + 0.04 * (all - clear));
		spec += hrLobe(soft * 2.0 + 0.22, s - 4.0 * shift) * exp(5.0 * cosPhi - 4.8) * (1.0 - f) * (1.0 - f) * f * all * exp2(hrLog * (0.6 / cosD)) * hrTint * 6.5;
		spec *= vPa.w;
		#ifdef HS_PHONE_WET
			if (hsSunny > 1.0 && vPe.w != 0.0) spec += hrLine(L, V, abs(vPe.w));
		#endif
		spec /= 1.0 + 0.9 * max(max(spec.r, spec.g), spec.b) * (1.0 + 1.5 * HR_WET);
		// the glow against the sun
		if (cosPhi < 0.2) spec += hrLobe(soft * 0.5 + 0.1, s - shift) * exp(-3.65 * cosPhi - 3.98) * 0.85 * all * (1.0 - 0.65 * HR_WET) * hrB.y * exp2(hrLog * 0.35);
	} else {
		clear = all = vPg.y * smoothstep(-0.2, 0.4, NoL);
		spec = hrHue * hrLobe(wide, s + 2.0 * shift) * 0.014 * clear * vPa.w;
	}
	reflectedLight.directDiffuse += directLight.color * material.diffuseColor * RECIPROCAL_PI * d * all;
	reflectedLight.directSpecular += directLight.color * spec * hrPart;
}
void RE_IndirectDiffuse_Phone(const in vec3 irradiance, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in PhysicalMaterial material, inout ReflectedLight reflectedLight) {
	vec3 light = irradiance * RECIPROCAL_PI;
	reflectedLight.indirectDiffuse += material.diffuseColor * light * vPd.w;
	reflectedLight.indirectSpecular += mix(vec3(1.0), hrHue, 0.7 * (1.0 - HR_WET * HR_WET * HR_WET * HR_WET)) * light * min(mix(0.12, 0.3, HR_WET), hrFresnel(abs(dot(geometryNormal, geometryViewDir)))) * vPg.x;
	#ifdef HS_PHONE_WET
		if (vPf.z > 1e-3) reflectedLight.indirectSpecular += hrLine(normalize(normalize(viewMatrix[1].xyz) + 0.9 * geometryNormal), geometryViewDir, vPf.z) * light;
	#endif
}
void RE_IndirectSpecular_Phone(const in vec3 radiance, const in vec3 irradiance, const in vec3 clearcoatRadiance, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in PhysicalMaterial material, inout ReflectedLight reflectedLight) {
	reflectedLight.indirectDiffuse += material.diffuseColor * irradiance * RECIPROCAL_PI * vPg.y;
	#ifdef USE_ENVMAP
		// (the sky's picture is read once: the plain material has done it)
		reflectedLight.indirectSpecular += radiance * (hrFresnel(abs(dot(geometryNormal, geometryViewDir))) + material.diffuseColor * hrTint * 0.12) * min(vPa.w, 3.0) * vPg.y;
	#endif
}
#undef RE_Direct
#define RE_Direct RE_Direct_Phone
#undef RE_IndirectDiffuse
#define RE_IndirectDiffuse RE_IndirectDiffuse_Phone
#undef RE_IndirectSpecular
#define RE_IndirectSpecular RE_IndirectSpecular_Phone
`;
