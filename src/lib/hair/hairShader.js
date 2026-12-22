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
uniform vec2 hrSpan;
varying vec3 vHrFlow;
varying vec3 vHrAt;
varying vec2 vHrUv;
float hrWet = 0.0;
`;

const PARS = /* glsl */ `
#include <lights_physical_pars_fragment>
vec3 hrT = vec3(0.0, 1.0, 0.0);
float hrShift = 0.04;
float hrWide = 0.1;
float hrGloss = 1.0;
float hrOpen = 1.0;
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
	vec3 spec = vec3(hrLobe(hrWide, s + 2.0 * hrShift) * 0.25 * cosHalf * f * lit);

	f = hrFresnel(cosD * 0.5);
	spec += hrLobe(hrWide * 2.0, s - 4.0 * hrShift) * exp(17.0 * cosPhi - 16.78) * (1.0 - f) * (1.0 - f) * f * lit * pow(colour, vec3(0.8 / cosD)) * hrTint * 2.0;
	spec *= hrGloss;

	#ifdef DOUBLE_SIDED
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
{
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
	shade = pow(max(shade, vec3(1e-4)), vec3(1.0 + 0.5 * wet)) * (1.0 - 0.25 * wet);
	material.diffuseColor = shade;
	material.diffuseContribution = shade;
	normal = normalize(normal + side * (0.35 * vary * (0.6 * mid + 0.4 * fine) * (1.0 - 0.7 * wet) + 1.3 * at * draw));
	hrT = normalize(hrT - normal * dot(hrT, normal));
	hrShift = hrA.z + 0.09 * vary * strand * (1.0 - 0.5 * wet);
	hrWide = hrA.y * (1.0 - 0.45 * wet);
	hrGloss = hrA.x * (1.0 + 0.5 * vary * strand) * (1.0 + 0.8 * wet) + 0.15 * wet;
	hrOpen = 1.0 - 0.75 * gap;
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
	return (low ? '#define TP_HAIR_LOW\n' : '') + HEAD + source.replace('#include <lights_physical_pars_fragment>', () => PARS).replace('#include <lights_fragment_begin>', () => BODY);
}
