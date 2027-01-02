// FUR IN GLSL: how a hair of a coat bends, and the undercoat. The light, the ribbon's varyings and the way they reach three's
// shader are long hair's own (hair/hairShader.js strandVertex, strandFragment): one strand light for both.
//
// Calm in motion: a hair is never drawn thinner than a pixel (a coat of fine hairs where edges are smoothed: 0.6 of one); with distance there are fewer, wider ones, each leaving by
// narrowing. The undercoat's dots fade into their own average cover before they get as small as a pixel. So nothing in the
// coat is finer than the picture can hold, which is what sparkles.
import { strandFragment, strandVertex } from '../hair/hairShader.js';

/** Where the mesh is: its own matrix, and its bones when it has some. */
const PLACE = /* glsl */ `
uniform mat4 fuMat;
uniform vec4 fuForm; // length in the world, lie, messy, clump
uniform vec4 fuPush; // wind and motion at the coat, how much it sways
uniform vec4 fuTime; // seconds, size of the object, 1 = grass
uniform vec3 fuFall;
#ifdef FUR_SKIN
uniform highp sampler2D fuBones;
uniform mat4 fuBind;
uniform mat4 fuUnbind;
attribute vec4 fuIndex; // the hairs' own are packed: a share of FUR_BY
attribute vec4 fuWeight;
#ifndef FUR_BY
#define FUR_BY 1.0
#endif
mat4 fuBone(float i) {
	int j = int(i * FUR_BY + 0.5) * 4, w = textureSize(fuBones, 0).x, x = j % w, y = j / w;
	return mat4(texelFetch(fuBones, ivec2(x, y), 0), texelFetch(fuBones, ivec2(x + 1, y), 0), texelFetch(fuBones, ivec2(x + 2, y), 0), texelFetch(fuBones, ivec2(x + 3, y), 0));
}
mat4 fuPlace() {
	return fuMat * fuUnbind * (fuBone(fuIndex.x) * fuWeight.x + fuBone(fuIndex.y) * fuWeight.y + fuBone(fuIndex.z) * fuWeight.z + fuBone(fuIndex.w) * fuWeight.w) * fuBind;
}
#else
mat4 fuPlace() {
	return fuMat;
}
#endif
// how far a shape key has moved a corner of the mesh (furMoved.js)
#ifdef FUR_FACE
uniform highp sampler2D fuMoved;
vec3 fuMove(int i) {
	int w = textureSize(fuMoved, 0).x;
	return texelFetch(fuMoved, ivec2(i % w, i / w), 0).xyz;
}
#endif
// gusts travel over the coat; a hair flutters a little by itself
vec3 fuSway(vec3 at, vec3 up, float own) {
	float force = length(fuPush.xyz);
	if (force < 1e-4) return vec3(0.0);
	float phase = dot(at, fuPush.xyz / force) * 5.0 / fuTime.y - fuTime.x * (1.5 + min(force, 3.0));
	float gust = 0.7 + 0.3 * sin(phase) + 0.2 * sin(phase * 2.3 + at.y * 4.0 / fuTime.y) + 0.12 * sin(fuTime.x * 7.0 + own * 40.0);
	vec3 push = fuPush.xyz * gust * fuPush.w;
	push -= up * min(0.0, dot(push, up)) * 0.8; // it presses the coat down, not through the skin
	return push / (1.0 + length(push) * 0.6);
}
`;

/** Grass on a ground too big to cover: no blade is stored. Rings of blades stand round the eye, each ring twice as wide apart and as
 * broad as the one inside it; where a blade stands is read from a map of the ground (coatCore.js groundMap). A blade belongs to
 * its place, not to the eye, so nothing swims while you walk. */
const FIELD = /* glsl */ `
uniform highp sampler2D fuMap; // height, the slope along both ways, length
uniform vec4 fuArea; // where the map starts, 1 / its size
uniform vec4 fuEye; // the eye over the map, blades apart, blades across a ring
uniform mat3 fuBase; // along the map, up, across it
vec4 aRoot, aRand;
vec3 aOut, aLay, aTuft;
float fuWide, fuHere, fuGrow;
vec3 fuLuck(uvec3 v) {
	v = v * 1664525u + 1013904223u;
	v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
	v ^= v >> 16u;
	v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
	return vec3(v >> 8u) / 16777216.0;
}
void fuBlade() {
	int across = int(fuEye.w + 0.5), k = gl_InstanceID, ring = k / (across * across);
	k -= ring * across * across;
	fuWide = exp2(float(ring));
	float gap = fuEye.z * fuWide;
	ivec2 id = ivec2(floor(fuEye.xy / (2.0 * gap))) * 2 + ivec2(k % across, k / across) - across / 2;
	vec3 luck = fuLuck(uvec3(ivec3(id, ring))), more = fuLuck(uvec3(ivec3(id, ring + 77)));
	vec2 at = (vec2(id) + luck.xy) * gap, off = abs(at - fuEye.xy);
	float d = max(off.x, off.y) / (float(across) * 0.5 * gap);
	fuGrow = pow(max(1.0, d * fuWide / 0.45), 0.88); // by distance, not by ring: no step where two meet
	fuHere = (1.0 - smoothstep(0.8, 1.0, d)) * (ring == 0 ? 1.0 : smoothstep(0.18, 0.4, d)); // well into the ring inside it: alone, a wider ring covers less
	// where two rings meet, blade after blade goes, each in a short stretch of its own: all of them narrowing at once is a band of dots
	float turn = 0.85 * fract(more.y * 7.3 + more.z * 3.7);
	fuHere = smoothstep(turn, turn + 0.15, fuHere);
	vec2 m = (at - fuArea.xy) * fuArea.zw, size = vec2(textureSize(fuMap, 0)), s = clamp(m * size - 0.5, vec2(0.0), size - 1.001), f = fract(s);
	ivec2 c = ivec2(s);
	vec4 a = texelFetch(fuMap, c, 0), b = texelFetch(fuMap, c + ivec2(1, 0), 0), e = texelFetch(fuMap, c + ivec2(0, 1), 0), g = texelFetch(fuMap, c + 1, 0);
	vec4 ground = mix(mix(a, b, f.x), mix(e, g, f.x), f.y);
	if (min(min(a.w, b.w), min(e.w, g.w)) <= 0.0 || any(lessThan(m, vec2(0.0))) || any(greaterThan(m, vec2(1.0)))) fuHere = 0.0;
	aRoot = vec4(fuBase * vec3(at.x, ground.x, at.y), ground.w);
	aOut = fuBase * normalize(vec3(-ground.y, 1.0, -ground.z));
	aLay = normalize(cross(aOut, fuBase[2]) + vec3(1e-6));
	float tuft = fuEye.z * 5.0;
	vec2 mid = floor(at / tuft), to = (mid + 0.2 + 0.6 * fuLuck(uvec3(ivec3(mid, 991))).xy) * tuft - at;
	aTuft = fuBase * vec3(to.x, 0.0, to.y);
	float patches = 0.5 + 0.25 * sin(at.x / fuEye.z * 0.021 + 2.0 * sin(at.y / fuEye.z * 0.013)) + 0.25 * sin(at.y / fuEye.z * 0.034 + at.x / fuEye.z * 0.011);
	aRand = vec4(luck.z, mix(more.x, patches, 0.7), more.y, more.z);
}
`;

const COAT_VERTEX = PLACE + '#ifdef FUR_FIELD\n' + FIELD + /* glsl */ `
#else
attribute vec4 aRoot; // place, length
attribute vec3 aOut;
attribute vec3 aLay;
attribute vec3 aTuft;
attribute vec4 aRand;
const float fuWide = 1.0, fuHere = 1.0, fuGrow = 1.0;
#endif
#ifdef FUR_FRINGE
attribute float aSoft; // furFringe.js: 0, 1 = a thin end, 2 = the undercoat between the hairs
uniform float fuMany;
varying vec2 vFuSoft; // how much of its pixels it covers, how pale it is
#endif
#ifdef FUR_FACE
attribute float aCorner; // the nearest corner of the mesh
#endif
uniform float fuSoft; // 1 = a fringe draws the last of every tip
uniform float fuSpread; // 1 = its tips are far lighter than the coat
uniform float fuSpan; // how long a packed way to a tuft is
uniform vec4 hsForm; // width, 0, undercoat, the fewest pixels a hair is wide
uniform vec4 hsView; // pixels per unit at 1 m, links, strands, 1 = no smooth edges (a thinner tip would break into dots)
uniform float hsWet;
vec4 fuKind; // aRand as it is drawn
vec3 hsP, hsT, hsN;
vec4 hsK;
bool hsGone;
void hsStrand() {
#ifdef FUR_FIELD
	fuBlade();
	if (fuHere <= 0.0) {
		hsGone = true;
		return;
	}
#endif
	mat4 M = fuPlace();
	mat3 R = mat3(M);
	float t = position.y / hsView.y, grass = fuTime.z;
#ifdef FUR_FRINGE
	float piece = t;
	bool fluff = aSoft > 1.5;
	if (!fluff) t = mix(0.45, 1.0, t);
#endif
	vec3 stand = aRoot.xyz;
#ifdef FUR_FACE
	stand += fuMove(int(aCorner + 0.5));
#endif
	vec3 root = (M * vec4(stand, 1.0)).xyz, up = normalize(R * aOut);
	up = normalize(mix(up, -fuFall, 0.6 * grass)); // grass grows to the sky, also on a slope
	vec3 lay = normalize(R * aLay), across = cross(up, lay);
	float len = fuForm.x * aRoot.w * mix(0.72, 1.08, aRand.z) * mix(1.0, 0.55 + 0.65 * aRand.w, grass) * (1.0 + 0.1 * log2(fuGrow));
#ifndef FUR_FRINGE
	len *= 1.0 - fuSoft * 0.34 * fract(aRand.z * 7.13 + aRand.x) * step(aRoot.w, 1.0); // uneven ends: thinner and thinner outwards, not a brush
#endif
	// each hair goes a little its own way, each tuft more so
	float turn = ((aRand.x - 0.5) * 0.9 + (aRand.y - 0.5) * 1.5) * fuForm.z * mix(1.0, 4.0, grass) * (1.0 - 0.6 * smoothstep(1.02, 1.6, aRoot.w)); // long hair falls together
	lay = lay * cos(turn) + across * sin(turn);
	float lie = clamp(fuForm.y * mix(1.0, 0.5 + 1.6 * aRand.z, grass) + (aRand.w - 0.5) * 0.5 * fuForm.z + 0.3 * hsWet, 0.0, 1.0);
	lie = mix(1.0, lie, mix(smoothstep(0.02, 0.5, aRoot.w), 1.0, grass)); // short coats lie flat
	lie = mix(lie, 0.93, 0.8 * (1.0 - grass) * smoothstep(0.55, 0.85, aRoot.w)); // long hair lies along the body, or a tail is a bottle brush
	float hang = (1.0 - grass) * smoothstep(1.02, 1.6, aRoot.w); // a mane, a horse's tail: longer than any coat, it falls
	vec3 low = normalize(mix(up * mix(1.0, 0.45, lie) + lay * lie * 0.7, up * 0.35 + lay * 0.9 + fuFall * 0.15, hang)); // out over the neck first
	vec3 high = normalize(up * mix(1.0, 0.16, lie) + lay * lie + fuFall * mix(0.12 + 0.5 * (1.0 - hsForm.z) + 0.3 * hsWet, /* long hair hangs */ 0.75 * lie * aRand.x + 0.2 * hsWet, grass) + fuSway(root, up, aRand.x));
	high = normalize(high + up * max(0.0, 0.08 + 0.1 * aRand.w - dot(high, up)) * (1.0 - hang) + (fuFall * 3.0 + lay * 1.6) * hang);
	vec3 tuft = R * aTuft * fuSpan;
	float pull = mix(fuForm.w * mix(0.35, 1.1, aRand.w), 1.0, hsWet * (1.0 - 0.5 * grass));
	vec3 mid = low * len * 0.45 + tuft * pull * 0.2, tip = mid + high * len * 0.6 + tuft * pull * 0.7;
	vec3 p = root + 2.0 * t * (1.0 - t) * mid + t * t * tip;
	vec3 T = normalize((1.0 - t) * mid + t * (tip - mid) + up * 1e-6);
	vec3 toEye = isOrthographic ? vec3(viewMatrix[0][2], viewMatrix[1][2], viewMatrix[2][2]) : cameraPosition - p;
	float far = isOrthographic ? 1.0 : max(length(toEye), 1e-3);
	vec3 side = normalize(cross(T, toEye) + vec3(1e-7));
	if (grass > 0.5) {
		// a blade keeps its own flat side, but never shows its edge alone
		vec3 flat3 = normalize(cross(T, vec3(cos(aRand.x * 44.0), 0.1, sin(aRand.x * 44.0))));
		side = normalize(mix(dot(flat3, side) < 0.0 ? -flat3 : flat3, side, 0.4));
	}
	float full = hsForm.x * fuGrow;
	if (grass > 0.5) full = min(full, len * (0.12 + 0.05 * log2(fuGrow))); // broader far away, but never a lump
	else full *= mix(0.2, 1.0, smoothstep(0.04, 0.5, aRoot.w)) * mix(0.55, 1.25, aRand.z); // a short coat (a face) is a fine one
	// is it here, how much of it: asked once, at its root, or a long hair could be here at one end and gone at the other
	vec3 rootEye = isOrthographic ? toEye : cameraPosition - root;
	float rootFar = isOrthographic ? 1.0 : max(length(rootEye), 1e-3);
	float px = full * hsView.x / rootFar;
#ifdef FUR_FIELD
	float keep = 1.0; // the rings are that already
#else
	float keep = clamp(px / hsForm.w, 0.05, 1.0);
#endif
#ifdef FUR_FRINGE
	float rank = float(gl_InstanceID) / fuMany;
#else
	float rank = float(gl_InstanceID) / hsView.z;
#endif
	float stay = keep >= 1.0 ? 1.0 : 1.0 - smoothstep(keep * 0.75, keep, rank);
	// the far side of the body is never seen
	if (dot(up, rootEye) < -0.55 * rootFar && grass < 0.5 && hang < 0.5) stay = 0.0;
	stay *= fuHere;
	float width = full / sqrt(keep) * max(1.0, hsForm.w / max(px / sqrt(keep), 1e-3)) * stay * mix(0.7, 1.2, aRand.w);
	float taper = 1.0 - (grass > 0.5 ? pow(t, 2.6) : smoothstep(0.1, 1.0, t)) * 0.92;
#ifdef FUR_THIN
	// few hairs, each of them broad: a broad start lay on the skin like a nail, a broad end was a spike. It starts narrow, is whole at the second row of its ribbon
	// (furRuntime.js THIN_ROWS) and soon gets narrow again
	if (grass < 0.5) {
		taper = t < 0.18 ? mix(0.1, 1.1, t / 0.18) : max(0.06, 1.1 * pow(max(0.0, 1.0 - (t - 0.18) / 0.82), 1.45));
		p += normalize(toEye) * 0.35 * full; // off the skin, toward the eye: lying in it, its start was striped
	}
#endif
	width *= max(taper, min(1.0, mix(0.64 * hsForm.w, 1.05, hsView.w) * far / max(width * hsView.x, 1e-6)));
#ifdef FUR_FRINGE
	// as thin as a hair is; under a pixel wide it is drawn a pixel wide and covers that much less of it: neither needles nor dots
	float thick = full / sqrt(keep) * (fluff ? 0.3 : 0.36) * (1.0 - 0.8 * smoothstep(fluff ? 0.1 : 0.5, 1.0, t));
	width = max(thick, 1.1 * far / hsView.x);
	float cover = min(1.0, thick / width) * stay;
	if (fluff) {
		// seen from above it would be a veil over the coat's own drawing
		stay *= 1.0 - smoothstep(0.35, 0.75, abs(dot(up, rootEye)) / rootFar);
		cover *= stay * (1.0 - 0.6 * piece);
	} else {
		p += side * (aSoft - 0.5) * full * (0.3 + 1.1 * piece);
		cover *= smoothstep(0.0, 0.25, piece); // it comes out of its ribbon
	}
	vFuSoft = vec2(cover, fluff ? 1.0 : 0.25 * piece);
#endif
	hsGone = stay <= 0.0;
	hsP = p + side * position.x * width;
	hsT = T;
	hsN = normalize(up + lay * 1.2 * hang + T * 0.25 * (1.0 - grass) - normalize(tuft + up * 1e-5) * t * (0.35 + 0.9 * hsWet));
#ifdef FUR_THIN
	hsN = normalize(mix(hsN, up, max(0.6, 1.0 - t / 0.58) * (1.0 - grass) * (1.0 - hang))); // lit as the skin under it
#endif
	hsK = vec4(t, position.x * 2.0, mix(mix(0.25, 0.42, grass), 1.0, t) * mix(0.8, 1.0, aRand.w) * (1.0 + hang * (0.3 + 0.9 * aRand.y)) * (1.0 + 0.7 * (1.0 - grass) * max(0.0, dot(up, fuFall))), px / sqrt(keep)); // long hair has light in it, lock by lock
#ifdef FUR_FIELD
	// far grass is on its way into the ground: its colour (soil() in furCore.js), its light
	float plain = 0.88 * clamp(log2(fuGrow) / 4.0, 0.0, 1.0);
	hsK.x = mix(t, 0.66, plain);
	hsK.z = mix(hsK.z, 0.95, plain);
	hsN = normalize(mix(hsN, normalize(R * aOut), plain));
	fuKind = mix(aRand, vec4(0.5), plain);
#else
	// Thinner than a pixel, it stands for the hairs beside it that are not drawn, and many together differ less than one: it goes toward the
	// middle of a hair by that much, in colour and in shade. What its lock shares (y) stays, and how wide it is drawn, or the outline went bald.
	float share = mix(sqrt(keep), 1.0, grass);
	// A black coat with white tips turns grey that way: near the eye its hairs keep their black and their white, a step away most of it fades.
	float held = mix(share, 1.0, fuSpread * mix(0.2, 1.0, smoothstep(0.22, 0.36, share)));
	hsK.x = mix(0.57, t, held);
	hsK.z *= mix(0.6775 / mix(0.25, 1.0, t), 1.0, held);
	fuKind = mix(vec4(0.5, aRand.y, 0.5, aRand.w), aRand, share);
#endif
}
`;

const SHELL_VERTEX = PLACE + /* glsl */ `
attribute vec3 aOut;
attribute vec4 aLay; // the way it lies, length
uniform vec4 fuHigh; // of the first layer, and of the next one more
uniform vec4 hsForm;
uniform vec4 hsView;
uniform float hsWet;
varying vec4 vFuAt; // the place on the skin, length
varying vec3 vFuLay;
const vec4 aRand = vec4(0.5);
vec3 hsP, hsT, hsN;
vec4 hsK;
bool hsGone;
void hsStrand() {
	mat4 M = fuPlace();
	mat3 R = mat3(M);
	float h = fuHigh.x + fuHigh.y * float(gl_InstanceID);
	vec3 stand = position;
#ifdef FUR_FACE
	stand += fuMove(gl_VertexID);
#endif
	vec3 root = (M * vec4(stand, 1.0)).xyz, up = normalize(R * aOut), lay = normalize(R * aLay.xyz + up * 1e-5);
	// it follows the whole coat while that is short, then stays under the long hairs
	float len = fuForm.x * hsForm.z * aLay.w * (1.0 - 0.42 * smoothstep(0.2, 0.6, aLay.w));
	float lie = mix(1.0, fuForm.y, smoothstep(0.02, 0.5, aLay.w));
	vec3 way = up * mix(0.9, 0.34, lie) * h + (lay * lie * 0.75 + fuSway(root, up, 0.5) * 0.4 + fuFall * 0.15) * h * h;
	hsP = root + way * len;
	hsT = normalize(up * mix(0.9, 0.34, lie) + lay * lie * 1.5 * h);
	hsN = up;
	hsGone = false; // a bare corner lies on the skin: thrown away, it would drag its triangle across the picture
	hsK = vec4(h, 0.0, h * (1.0 + 0.9 * max(0.0, dot(up, fuFall))), 1.0); // the ground throws light back under a belly
	vFuAt = vec4(position, aLay.w);
	vFuLay = aLay.xyz;
}
`;

/** One dot of the undercoat: a cell of a grid in the mesh's own space, its hair somewhere in it. */
const SHELL_CELL = /* glsl */ `
varying vec4 vFuAt;
varying vec3 vFuLay;
uniform float fuCell;
uniform vec4 fuHigh; // of the first layer, and of the next one more
vec4 fuR, fuK;
float fuCover;
float fuHash(vec3 id) {
	vec3 q = fract(id * vec3(0.1031, 0.1030, 0.0973));
	q += dot(q, q.yxz + 33.33);
	return fract((q.x + q.y) * q.z);
}
float fuNoise(vec3 p) {
	vec3 i = floor(p), f = fract(p);
	f = f * f * (3.0 - 2.0 * f);
	vec2 o = vec2(0.0, 1.0);
	return mix(mix(mix(fuHash(i), fuHash(i + o.yxx), f.x), mix(fuHash(i + o.xyx), fuHash(i + o.yyx), f.x), f.y),
		mix(mix(fuHash(i + o.xxy), fuHash(i + o.yxy), f.x), mix(fuHash(i + o.xyy), fuHash(i + 1.0), f.x), f.y), f.z);
}
float fuEven = 1.0; // makes up for the light coarser cells lose
// how far from the hair of the cell at 'c', drawn long along the way it lies: 'press' = how much of its length does not count
float fuDot(vec3 at, vec3 c, vec3 lay, float press, out vec3 luck) {
	vec3 id = floor(c), q = fract(id * vec3(0.1031, 0.1030, 0.0973));
	q += dot(q, q.yxz + 33.33);
	luck = fract((q.xxy + q.yxx) * q.zyx);
	vec3 d = at - id - 0.5 - (luck - 0.5) * 0.7;
	return length(d - lay * dot(d, lay) * press);
}
`;
/** single hairs of the undercoat give this much of the light its average gives (measured on a fox and a cat) */
const HAIRY = '0.62';
const SHELL_DOT = /* glsl */ `
	if (vFuAt.w < 0.004) discard;
	fuK = vHsK;
	{
		float h = vHsK.x;
		vec3 at = vFuAt.xyz * fuCell, lay = normalize(vFuLay + vec3(1e-6)), wide = at, luck, l2;
		float size = max(length(dFdx(at)), length(dFdy(at))); // cells a pixel
		// a short coat (a face) is a fine one; every coat is finer where a hair would be many pixels wide: the eye is near, or the skin
		// is stretched, as on a closed lid. They meet in patches, not along a line
		if (vFuAt.w < 0.22 || size < 0.14) {
			float patch3 = fuNoise(at * 0.35);
			float finer = (vFuAt.w < 0.13 + 0.09 * patch3 ? 1.5 : 1.0) * exp2(clamp(floor(log2(0.14 / max(size, 1e-4)) + patch3), 0.0, 2.0));
			at *= finer;
			size *= finer;
		}
		// a step away its cells are too fine for a hair each, and a face would be a smear: up to twice as coarse there, and the hairs longer
		// and narrower, or they would be scales
		float slim = smoothstep(0.2, 0.35, size), press = mix(0.72, 0.88, slim);
		fuEven = mix(${HAIRY}, 1.0, smoothstep(0.3, 0.8, size)); // how light it is goes by the distance, not by which cells are drawn
		if (size > 0.2) {
			float coarser = exp2(clamp(floor(log2(0.4 / size) + fuNoise(wide * 0.35)), -1.0, 0.0));
			at *= coarser;
			size *= coarser;
		}
		float d = fuDot(at, at, lay, press, luck), d2 = fuDot(at, at - lay * 0.9, lay, press, l2);
		if (d2 < d) { d = d2; luck = l2; }
		d2 = fuDot(at, at + lay * 0.9, lay, press, l2);
		if (d2 < d) { d = d2; luck = l2; }
		if (slim > 0.0) {
			d2 = fuDot(at, at - lay * 1.8, lay, press, l2);
			if (d2 < d) { d = d2; luck = l2; }
			d2 = fuDot(at, at + lay * 1.8, lay, press, l2);
			if (d2 < d) { d = d2; luck = l2; }
		}
		// the coat is higher here and lower there, or it would be one flat colour where it points at the eye
		float lump = 0.5 + 0.25 * (sin(wide.x * 0.31 + 2.0 * sin(wide.y * 0.23)) + sin(wide.y * 0.29 + wide.z * 0.33 + 2.0 * sin(wide.z * 0.19 + wide.x * 0.11)));
		float tall = mix(0.55, 1.0, luck.x) * mix(0.75, 1.0, lump);
		float r = mix(0.62, 0.12, h / tall) * mix(1.0, 0.6, slim);
		float edge = max(size * 0.7, 0.02);
		float dot3 = h < tall ? smoothstep(r + edge, r - edge, d) : 0.0;
		// what the dots cover on average at this height
		float mean = (1.0 - smoothstep(0.55, 1.0, h)) * mix(0.95, 0.12, h);
		float far = smoothstep(0.45, 1.0, size);
		fuEven /= mix(${HAIRY}, 1.0, far);
		fuCover = mix(dot3, mean, far);
		// too fine to tell apart: streaks of several hairs, until those are too fine as well
		float streak = 0.5;
		if (far > 0.0) {
			streak = (fuNoise(at * 0.45) + fuNoise((at + lay * 3.0) * 0.45) + fuNoise((at - lay * 3.0) * 0.45)) / 3.0;
			streak = mix(clamp(0.5 + (streak - 0.5) * 1.6, 0.0, 1.0), 0.5, smoothstep(0.4, 1.2, size * 0.45));
		}
		fuR = vec4(mix(luck, vec3(streak), far), 0.5);
		fuK.z *= mix(1.0, 0.78 + 0.42 * streak, far);
		fuK.z *= mix(0.76, 1.02, lump);
		fuK.w = 1.0 / max(size * mix(3.0, 0.6, far), 1e-3);
		// the lowest layer drawn has no holes, or the bare skin glints through them
		if (fuCover <= 0.5 && h > fuHigh.x + 0.5 * fuHigh.y) discard; // hair or none: alpha to coverage draws lines and dots on some cards
	}
`;

/** a blade of grass near the eye: its fold, some of them yellower, a few dry */
const BLADE = /* glsl */ `
if (fuTime.z > 0.5) {
	float near = smoothstep(2.0, 6.0, vHsK.w);
	diffuseColor.rgb *= mix(1.0, 0.8 + 0.34 * smoothstep(0.0, 0.35, abs(vHsK.y)) + 0.1 * clamp(vHsK.y, -1.0, 1.0), near);
	diffuseColor.rgb *= mix(vec3(0.86, 1.0, 0.9), vec3(1.22, 1.04, 0.8), vHsR.x);
	diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.38, 0.29, 0.12), 0.65 * smoothstep(0.88, 0.94, vHsR.w) * smoothstep(0.1, 0.5, vHsK.x));
}`;

const DARK = 'shade *= mix(0.6, 1.0, smoothstep(0.0, 0.6, along)) * mix(0.92, 1.3, along);';
const OPEN = 'hrOpen = mix(mix(0.13, 1.0, pow(clamp(vHsK.z, 0.0, 1.0), 1.6)), 1.0, vHsF);';
/** few hairs shade nothing: the less closed a coat is, the more each is the colour and in the light of the skin it stands on @param {string} s */
const open = (s) =>
	s
		.replace('#include <common>', '#include <common>\nuniform float fuDeep;')
		.replace('float vary = hrB.x', 'float vary = hrB.x * mix(0.3, 1.0, fuDeep)')
		.replace(DARK, 'shade *= mix(1.0, mix(0.6, 1.0, smoothstep(0.0, 0.6, along)) * mix(0.92, 1.3, along), fuDeep);')
		.replace(OPEN, OPEN + '\n\thrOpen = mix(1.0, hrOpen, fuDeep);');

/** the least level's broad hairs: one starts in the colour and the light of the skin, and its end keeps near them, or each is a light splinter on it */
const THIN_LIGHT = /* glsl */ `
#ifdef FUR_THIN
	if (fuTime.z < 0.5) {
		fuBorn = 1.0 - smoothstep(0.12, 0.45, along);
		shade = mix(mix(shade, clamp(shade, 0.9 * fuOwn, 1.05 * fuOwn), smoothstep(0.0, 0.5, along)), fuOwn, fuBorn);
		material.diffuseColor = material.diffuseContribution = shade;
		normal = normalize(mix(normal, out3, fuBorn));
		hrGloss = mix(hrGloss * (1.0 - 0.7 * smoothstep(0.1, 0.8, along)), fuSkin.y, fuBorn);
		hrWide = mix(hrWide, fuSkin.z, fuBorn);
		hrT = normalize(hrT - normal * dot(hrT, normal) * fuBorn);
	}
#endif
`;
const LAMBERT = '	float d = saturate((dot(mix(geometryNormal, hrFacing(V, geometryNormal), 0.3), L)';
const THIN_OPEN = 'hrOpen = mix(1.0, hrOpen, fuDeep);';
/** where a hair starts it is lit as the painted coat under it, by that one's own numbers: as plain skin, without its soft light, it was a dark wedge @param {string} s */
const born = (s) =>
	s
		.replace('#include <common>', '#include <common>\n#ifdef FUR_THIN\nuniform float fuMark;\nuniform vec4 fuSkin; // light of the painted coat: how soft, its gloss, how wide that is, how open\nfloat fuBorn = 0.0;\nvec3 fuOwn;\n#endif')
		.replace(THIN_OPEN, THIN_OPEN + '\n#ifdef FUR_THIN\n\thrOpen = mix(hrOpen, fuSkin.w, fuBorn);\n#endif\n')
		.replace(LAMBERT, '#ifdef FUR_THIN\n\twrap = mix(wrap, 0.5 * fuSkin.x * (1.0 - 0.6 * hrWet), fuBorn);\n#endif\n' + LAMBERT)
		// corner shadows read one depth a pixel, and a hair a pixel wide had black dots: it marks its pixels for them (n8aoHalfRes.js spareHair)
		.replace('#include <dithering_fragment>', '#include <dithering_fragment>\n#ifdef FUR_THIN\n\tgl_FragColor.a *= fuMark;\n#endif');

/** root to tip: the record's second colour @param {string} s */
const tipped = (s) =>
	open(s)
		.replace('#include <common>', '#include <common>\nuniform vec4 fuTip;\nuniform vec4 fuTime;\n#ifdef FUR_THIN\n#define FU_TIP (0.55 * fuTip.a)\n#else\n#define FU_TIP fuTip.a\n#endif')
		.replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb += vec3(0.022, 0.017, 0.014) * (max(0.0, vHsK.z - 1.0) + (fuTime.z > 0.5 ? 0.0 : 0.55 * vHsR.x)); // black hair is never black\ndiffuseColor.rgb = mix(diffuseColor.rgb, fuTip.rgb, FU_TIP * smoothstep(0.25, 1.0, vHsK.x) * mix(0.6, 1.0, smoothstep(1.0, 4.0, vHsK.w)));\n#if defined( FUR_THIN ) && ! defined( FUR_FIELD )\nfuOwn = diffuseColor.rgb;\n#endif' + BLADE);

const SHADE_AT = 'worldPosition.xyz += normalize(hsN) * (hsForm.y + hsForm.x * 20.0);';
/** @param {string} s @param {boolean} lit */
export const coatVertex = (s, lit) => strandVertex(s, lit, COAT_VERTEX).replace('vHsR = aRand;', 'vHsR = fuKind;').replace(SHADE_AT, `$&
// A coat's own shadow on itself is hsK.z. The map's is too coarse for hairs, and its soft filter turns it into dots: so the map is
// asked over the coat (fuTime.w, furCore.js shadeAsked), where only other things throw a shadow.
	worldPosition.xyz += fuTime.z > 0.5 ? -fuFall * (1.2 - 0.7 * hsK.x) * fuForm.x : normalize(hsN) * fuTime.w;`);
/** @param {string} s */
export const coatFragment = (s) => born(tipped(strandFragment(s))).replace('hrOpen = mix(mix(0.13', 'hrGloss *= 1.0 - 0.65 * smoothstep(1.0, 1.2, vHsK.z); // a mane is coarse: with a coat\'s gloss black hair is grey\n' + THIN_LIGHT + '	hrOpen = mix(mix(0.13');
/** the soft edge: the coat's own light, see-through, its undercoat paler than the coat @param {string} s */
export const fringeFragment = (s) =>
	coatFragment(s)
		.replace('#include <common>', '#include <common>\nvarying vec2 vFuSoft;')
		.replace('#include <alphamap_fragment>', '#include <alphamap_fragment>\ndiffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * 1.3 + vec3(0.055, 0.05, 0.045), 0.7 * vFuSoft.y * (1.0 - 0.8 * hsWet));\ndiffuseColor.a *= vFuSoft.x;');
/** @param {string} s */
export const shellVertex = (s) => strandVertex(s, true, SHELL_VERTEX);
/** @param {string} s */
export const shellFragment = (s) =>
	tipped(strandFragment(s))
		.replaceAll('vHsR', 'fuR')
		.replace('centroid varying vec4 fuR;', '')
		.replace('float along = clamp(vHsK.x, 0.0, 1.0);', 'float along = fuK.x;')
		.replace('hrOpen = mix(mix(0.13', 'hrGloss *= 0.45; // the undercoat is matt: at the rim it would go pale\n	hrOpen = mix(mix(0.13')
		.replaceAll('vHsK.w', 'fuK.w')
		.replaceAll('vHsK.z', 'fuK.z')
		.replace('#include <common>', '#include <common>\n' + SHELL_CELL)
		.replace('#include <clipping_planes_fragment>', () => '#include <clipping_planes_fragment>\n' + SHELL_DOT)
		.replace('#include <alphamap_fragment>', '#include <alphamap_fragment>\ndiffuseColor.rgb *= fuEven;');
