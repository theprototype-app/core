// Colours by hand (hairMap.js), as the hair's shaders read them: the scalp once a pixel, a strand once a corner. A head without
// any skips it all, and one whose colours are all in the first layer skips the other layers' work (HS_LAYERS beside HS_HAND: handDefines). The scalp under strands reads them worked out beforehand (HS_LAID). The Cinematic twin is `handNodes` in cinematic/hairCover.js: change both together.
// @ts-ignore - no bundled three type declarations (project-wide)
import * as THREE from 'three';

/** places across and steps along, as in hairMap.js (which is loaded only where there are colours) */
export const [ACROSS, ALONG] = [48, 8];

/** hmRead: how much of which colour is at a place (q = the way out from the middle of the head: the figure's left, up, its face) and that far
 * along the hair, times how much of it there is; hmOn: over the hair's own */
export const MAP_READ = /* glsl */ `
vec2 hmPlace(vec3 q) {
	float flat1 = length(q.xz), r = 0.5 * min(1.0, atan(flat1, q.y) / 2.51327412);
	return clamp((0.5 + r * q.xz / max(flat1, 1e-6)) * 48.0, 0.5, 47.5);
}
vec4 hmRead(sampler2D map, vec3 q, float t, float layer) {
	vec2 at = hmPlace(q);
	float s = clamp(t, 0.0, 1.0) * 7.0, a = min(floor(s), 6.0);
	const vec2 size = vec2(48.0, 1536.0);
	at.y += layer * 384.0 + a * 48.0;
	return mix(texture2D(map, at / size), texture2D(map, (at + vec2(0.0, 48.0)) / size), s - a);
}
vec4 hmLit(vec4 c, float wet) {
	if (c.a < 0.004) return vec4(0.0);
	vec3 k = c.rgb / c.a;
	return vec4(mix(k / 12.92, pow((k + 0.055) / 1.055, vec3(2.4)), step(0.04045, k)) * wet * c.a, c.a);
}
// a colour (times its much) over what is there, so much of it
vec4 hmOver(vec4 c, vec4 on, float much) {
	return vec4(c.rgb * (1.0 - much) + on.rgb / max(on.a, 1e-4) * much, 1.0 - (1.0 - c.a) * (1.0 - much));
}
#ifdef HS_LAYERS
float hmSide = 1.0; // is this side of the head the one that is looked at: a strand picked by itself on the far side was ragged bits behind the neck
float hmTop = 0.0; // of a strand picked by itself, and less of a wide tress: it lies over the hair beside it, or it came and went
// all layers of it (hairMap.js LAYERS): luck = this tress's number, 0..1: where so many of ten take the other colour, those under it do, each from
// its own height on; under = how much it lies beneath other hair; more = has the head those layers; hair = this hair's own numbers: is it woven into a wide tress, its tone; lock = half a lock, as an angle; group = the number of the few hairs it hangs with, and how much thinner than a few pixels it is
vec4 hmAll(sampler2D map, vec3 q, float t, float wet, float more, float luck, float under, vec2 hair, float lock, vec2 group) {
	// (among fine highlights the edge of the colour under them is woven too, each few hairs in a tone of their own: it was a line)
	vec4 c = hmLit(hmRead(map, more > 1.5 && more < 2.5 ? q + vec3(0.0, 0.0, 0.3 * length(q) * (fract(group.x * 8.9) - 0.5)) : q, more > 1.5 && more < 2.5 ? clamp(t + 0.36 * (fract(group.x * 3.7) - 0.5) * smoothstep(0.0, 0.2, t) * (1.0 - smoothstep(0.6, 1.0, t)), 0.0, 1.0) : t, 0.0), wet);
	if (more > 1.5) {
		// (a middling tress: each few hairs begin at a height of their own)
		float from1 = more > 2.5 && more < 3.5 ? clamp(t + 0.4 * (group.x - 0.5) * smoothstep(0.0, 0.3, t) * (1.0 - smoothstep(0.7, 1.0, t)), 0.0, 1.0) : t;
		// (a fine one: the edge of a painted part goes in and out by a finger's width)
		vec3 to1 = more < 2.5 ? q + vec3(0.0, 0.0, 0.34 * length(q) * (fract(group.x * 5.3) - 0.5)) : q;
		vec4 lights = hmLit(hmRead(map, to1, from1, 1.0), wet), inner = hmLit(hmRead(map, q, t, 2.0), wet), one = hmLit(hmRead(map, q, t, 3.0), wet);
		// (a little darker where it has just grown, and no two hairs quite alike: in one tone they were painted on)
		float tone = exp2(0.9 * (hair.y - 0.5)), grown = 0.65 + 0.35 * smoothstep(0.0, 0.12, t);
		c = hmOver(c, vec4(inner.rgb * mix(tone, 1.0, 0.5) * mix(0.32, 1.0, smoothstep(0.3, 0.9, t)), inner.a), inner.a * under); // (darker up under the head)
		// a wide tress keeps four of ten hairs of its own, more of them at the crown, and the few hairs that hang together are of three depths: solid, it was a block
		float woven = more > 3.5 ? max(step(hair.x, 0.3 + 0.3 * smoothstep(0.05, 0.4, t)), smoothstep(0.7, 1.0, lights.a)) : 1.0;
		// (on top of the head all of them lie side by side: as many there were a light patch with an edge)
		float taken = clamp((lights.a * (more > 3.5 ? 1.16 - 0.45 * smoothstep(0.5, 0.95, q.y / max(length(q), 1e-6)) : 1.16) - luck) / 0.16, 0.0, 1.0), deep = fract(group.x * 7.3);
		vec3 three = exp2((floor(deep * 3.0) - 1.0) * vec3(0.24, 0.32, 0.42)); // (the deeper ones are warmer)
		// a light hair no wider than a pixel among dark ones was a row of dashes: now one, now the other lies in front. So far off its colour is that of
		// the hairs it hangs with, so many groups light as the share asks for, and a group lies in front of the next one as a whole
		float some = clamp(1.3 * lights.a - 0.09 * (1.0 - smoothstep(0.2, 0.5, lights.a)), 0.13, 1.0), few = smoothstep(1.0 - some, 1.18 - some, group.x), fill = min(mix(0.66, 0.85, smoothstep(0.2, 0.5, lights.a)), lights.a / max(some - 0.09, 0.05));
		float much = more > 3.5 ? max(taken * mix(woven, 0.35 + 0.4 * smoothstep(0.2, 0.5, deep), 0.9 * group.y), 0.25 * lights.a * group.y) : more > 2.5 ? mix(taken, lights.a, 0.4 * group.y) : mix(taken, max(few * fill, 0.4 * lights.a * lights.a), 0.95 * group.y);
		// (many light ones: what is left between them is a darker honey, on brown they were strings)
		if (more < 2.5) c = hmOver(c, vec4(lights.rgb * vec3(0.46, 0.36, 0.27), lights.a), 0.8 * smoothstep(0.3, 0.55, lights.a));
		c = hmOver(c, vec4(lights.rgb * mix(tone, 1.0, 0.6 * group.y) * (0.5 + 0.5 * smoothstep(0.0, 0.2, t)) * three, lights.a), much);
		// whole locks, so near to the press that there is always one and seldom two: a phone has fewer and wider ones
		float pick = clamp(1.0 - smoothstep(0.0, 0.22, 0.95 * lock), 0.15, 0.75), single = smoothstep(pick - 0.04, pick + 0.04, one.a) * smoothstep(0.0, 0.05, t - 0.06 * hair.x) * mix(1.0, step(0.12, fract(hair.x * 5.7)), 0.8) * hmSide; // (each hair begins at its own height, a few keep their colour)
		c = hmOver(c, vec4(one.rgb * tone * grown, one.a), single);
		hmTop = max(max(single, 0.25 * inner.a * under), more > 3.5 ? 0.55 * smoothstep(0.0, 0.3, taken) : more > 2.5 ? 0.2 * taken : 0.3 * few * min(1.0, 6.0 * lights.a));
	}
	return c;
}
// how much it hangs under other hair: what grows low on the head; of a lock's bed (which lies on the head) what grows a little higher too, and all of it further
// down, where the rest hangs over it: at the crown the bed is seen
float hmLow(vec3 q, float bed, float t) {
	return max(1.0 - smoothstep(-0.4, -0.05, q.y / max(length(q), 1e-6) - 0.3 * bed), bed * smoothstep(0.5, 0.75, t));
}
#endif
vec3 hmOn(vec3 own, vec4 c) {
	return own * (1.0 - c.a) + c.rgb;
}
`;

/** the scalp's: `hrOwn` is the hair's colour at this place from here on (hrPaint, first of all) */
export const MAP_SCALP = /* glsl */ `
#ifdef HS_LAID
uniform sampler2D hrLaid; // all layers as the skin under strands shows them (hairMapLook.js lay): first at the roots, then the hair that hangs over it
#else
uniform sampler2D hrMap;
#endif
uniform vec3 hrMapAt; // is there one (1; with more layers 2 to 4: how wide its tresses are), how far down the middle of the head is, how much darker water makes it
vec4 hrOwnHere = vec4(0.0);
float hrHand = 0.0; // how much of it is by hand, where the hair is clipped
vec4 hrVeil = vec4(0.0); // the colour of the long hair that hangs over this skin, how much of it there is
float hrUnder = 0.0; // on the underside of the head, where next to no light comes
void hrPaint(vec3 own) {
	hrOwnHere = hrOwn;
	if (hrMapAt.x < 0.5) return;
	float down = (hrSpan.x - vHrAt.y) / hrSpan.y;
	// with strands on it the scalp is their roots; without, a hair is as long as the hair goes down
	vec3 way = vec3(vHrAt.x, vHrAt.y - hrSpan.x + hrMapAt.y * hrSpan.y, vHrAt.z);
	#ifdef HS_LAID
	// (both hang on the place alone here: worked out at every pixel it was the same sum again and again)
	vec2 place = hmPlace(way);
	vec4 c = hmLit(texture2D(hrLaid, place / vec2(48.0, 96.0)), hrMapAt.z);
	#else
	float round1 = atan(vHrAt.x, -vHrAt.z), streak = sin(round1 * 113.0 + 5.0 * sin(round1 * 13.0)) * sin(down * 38.0 + 4.0 * sin(round1 * 71.0) + 3.0 * sin(round1 * 29.0));
	// clipped hair is only painted here, whole short hairs: what is seen of them is most of the way to their tips, on their way out from under the long hair
	bool clipped = hrBare < 0.5 && hrCap.w > 1.1 && hrCap.w < 1.5;
	float far1 = clipped ? clamp(1.3 - 1.4 * vHrAt.z / hrCap.z, 0.0, 1.0) * clamp(0.45 + 0.9 * (down - 0.4) + 0.08 * streak, 0.0, 0.9) : 0.0;
	#ifdef HS_LAYERS
	// (its tresses are lines down the head, as wide as the head has them; under strands they are their roots, too thin to tell apart)
	float line = round1 * (hrMapAt.x > 3.5 ? 5.0 : hrMapAt.x > 2.5 ? 9.0 : 16.0) + 0.35 * sin(down * 9.0 + round1 * 3.0), tress = fract(sin(floor(line) * 12.9898) * 43758.5453);
	vec4 c = hmAll(hrMap, way, hrBare > 0.5 ? down / max(hrCap.x, 0.05) : far1, hrMapAt.z, hrMapAt.x, hrBare > 0.5 || clipped ? tress : 0.5, hmLow(way, 0.0, 0.0), vec2(0.5), 0.08, vec2(0.5, 0.0));
	#else
	vec4 c = hmLit(hmRead(hrMap, way, hrBare > 0.5 ? down / max(hrCap.x, 0.05) : far1, 0.0), hrMapAt.z);
	#endif
	// in one bright colour it was a flat print. Its tone goes up and down, and where the colour is thin it comes in streaks
	if (clipped) {
		hrHand = c.a;
		c *= 1.0 + (1.0 - c.a) * min(1.0, 4.0 * c.a) * streak;
		c.rgb *= exp2(0.35 * streak - 0.15);
	}
	#endif
	// what light there is on the skin behind long hair came through that hair. In a gap it was a black hole, seen the more the brighter the colour. (The Cinematic view has light enough there)
	if (hrBare < 0.5 && hrCap.w > 1.5) {
		#ifdef HS_LAID
		vec4 over = hmLit(texture2D(hrLaid, (place + vec2(0.0, 48.0)) / vec2(48.0, 96.0)), hrMapAt.z);
		#else
		#ifdef HS_LAYERS
		vec4 over = hmAll(hrMap, way, 0.3, hrMapAt.z, hrMapAt.x, 0.5, 1.0, vec2(0.5), 0.08, vec2(0.5, 0.0));
		#else
		vec4 over = hmLit(hmRead(hrMap, way, 0.3, 0.0), hrMapAt.z);
		#endif
		#endif
		hrVeil = vec4(over.rgb / max(over.a, 1e-3), over.a * (1.0 - smoothstep(-0.1, 0.25, vHrAt.z / hrCap.z)) * smoothstep(0.35, 0.6, down));
		hrUnder = smoothstep(0.6, 0.95, down);
	}
	if (c.a > 0.0) hrOwnHere = vec4(hmOn(hrOwn.w > 0.5 ? hrOwn.rgb : own, c), 1.0);
}
#define hrOwn hrOwnHere
`;
/** a scalp without colours by hand: its program has nothing of them (hairRuntime.js handProgram) */
export const NO_SCALP = /* glsl */ `
const float hrHand = 0.0;
const vec4 hrVeil = vec4(0.0);
const float hrUnder = 0.0;
void hrPaint(vec3 own) {}
`;

/** a strand's: its root's place, wherever the head is. Only in the programs of heads with colours (their material's define, `hairStrands.js`):
 * asked by a number instead, it made every hair without colours up to 14 % slower */
export const MAP_STRAND = /* glsl */ `
#ifdef HS_HAND
uniform sampler2D hsMap;
uniform vec4 hsMapAt; // is there one (1; with more layers 2 to 4: how wide its tresses are), half a lock seen from the middle of the head, how much darker water makes it, is it blown about
uniform mat4 hsMapOf; // the world to the ways out from the middle of the head
// (what is short or grows on a forehead its caller says: a soaked curl's root has no fourth number)
vec4 hsHand(float t, float brief, bool forehead) {
	if (hsMapAt.x < 0.5) return vec4(0.0);
	// each hair has its own depth of colour; on short hair, whose locks end all over the head, much more so: whole locks in the tips' colour were spots
	t = clamp(t + (fract(aRand.z * 5.3 + aRand.y * 2.9) - 0.5) * (0.6 * t * (1.0 - t) + 0.5 * brief * t), 0.0, 1.0);
	int g0 = int(mod(aGuide.x, 512.0) + 0.5), last = int(hsView.y + 0.5);
	vec3 root = texelFetch(hsTex, ivec2(0, g0), 0).xyz + mat3(texelFetch(hsTex, ivec2(last + 1, g0), 0).xyz, texelFetch(hsTex, ivec2(last + 2, g0), 0).xyz, texelFetch(hsTex, ivec2(last + 3, g0), 0).xyz) * (aRoot.xyz + (aBlend.z < -0.5 ? vec3(0.0) : aLock.xyz)); // (a lock is one colour: where two meet, hair by hair was a mix of both)
	// a forehead's few short hairs are not the tips of anything: in the tips' colour they were specks
	vec3 way = (hsMapOf * vec4(root, 1.0)).xyz;
	#ifdef HS_LAYERS
	// a tress: a whole lock, a quarter of one (the side of its middle it grows on), or a few hairs
	vec3 side1 = step(vec3(0.0), aLock.xyz);
	float luck = fract(aRand.y * 5.37 + (hsMapAt.x > 3.5 ? 0.0 : dot(side1, vec3(0.31, 0.47, 0.23)) + (hsMapAt.x > 2.5 ? 0.0 : 3.7 * aRand.x)));
	// seen from outside, the lower hair shows only between the locks over it, and not above the jaw; from the inside (the far side of the head, past
	// the neck) all of it is the under layer. (Short hair covers nothing: there it is the nape, as on the clipped skin)
	vec3 eye1 = (hsMapOf * vec4(cameraPosition, 1.0)).xyz;
	float toward1 = dot(way.xz, eye1.xz) / max(length(way.xz) * length(eye1.xz), 1e-6);
	// (and in wind where it hangs now: a lock of this side that wind blows past the neck shows its inner side there, and was a black hole. Hanging still it would change its colour as the head turns)
	vec3 now1 = (hsMapOf * vec4(hsP, 1.0)).xyz;
	float past1 = dot(now1.xz, eye1.xz) / max(length(now1.xz) * length(eye1.xz), 1e-6);
	// (of a lock beside the face the inner side is seen sooner, past the chin: it was a black patch beside the neck)
	float turned1 = 0.35 * smoothstep(0.15, 0.55, way.z / max(length(way.xz), 1e-6));
	hmSide = smoothstep(-0.45, -0.1, toward1);
	float inside1 = max((1.0 - smoothstep(-0.2 + turned1, 0.25 + turned1, toward1)) * smoothstep(0.3, 0.5, t), hsMapAt.w * (1.0 - smoothstep(-0.35 + turned1, 0.05 + turned1, past1)) * smoothstep(0.25, 0.4, t)) * (1.0 - brief);
	float later = 0.3 * fract(aRand.y * 7.9 + 0.17) * (1.0 - brief); // each lock begins at its own height
	// (whole locks: hair by hair between black ones it was teal dots that crept)
	float low1 = hmLow(way, fract(aRand.y * 3.71 + 0.3) < 0.17 ? 1.0 - brief : 0.0, t - later + 0.08);
	float under = max(inside1, low1 * mix(step(fract(aRand.y * 3.71 + 0.3), 0.37) * smoothstep(0.36, 0.56, t - later), 1.0, brief));
	vec4 c = hmAll(hsMap, way, forehead ? 0.3 * t : t, hsMapAt.z, hsMapAt.x, luck, under, vec2(fract(aRand.x * 11.3 + aRand.w * 5.9), fract(aRand.z * 9.7 + aRand.x * 3.3)), hsMapAt.y, vec2(fract(aRand.y * 5.37 + dot(side1, vec3(0.31, 0.47, 0.23))), 1.0 - smoothstep(1.0, 3.0, hsForm.x * hsView.x / max(distance(cameraPosition, root), 1e-3))));
	hmTop *= smoothstep(-0.1, 0.3, toward1); // (only on the side one looks at: from behind it would show through)
	#else
	vec4 c = hmLit(hmRead(hsMap, way, forehead ? 0.3 * t : t, 0.0), hsMapAt.z);
	#endif
	// where it is thin some hairs take more of it than others: all alike, teal over brown was one grey
	c *= 1.0 + 1.4 * (1.0 - c.a) * (fract(aRand.x * 7.7 + aRand.z * 3.1) - 0.5) * min(1.0, 4.0 * c.a);
	// blue, teal and green differ less from hair to hair by their pigment than brown does (hsPigment), and were one flat sheet: some hairs and locks are deeper
	float most = max(c.g, c.b), cool = clamp((most - c.r) / max(most, 1e-4), 0.0, 1.0);
	c.rgb *= mix(1.0, exp2(-0.35 + 1.1 * (aRand.x - 0.5) + 0.9 * (aRand.y - 0.5)), cool);
	return c;
}
#else
vec4 hsHand(float t, float brief, bool forehead) { return vec4(0.0); }
#endif
`;

/** A mesh's own space to the ways out from the middle of its head, as the scalp's shader has them (hairRuntime.js `measure`).
 * @param {any} u the scalp's numbers @param {number} at how far down the middle is, in heights @param {any} [out] */
export function waysOf(u, at, out = new THREE.Matrix4()) {
	const [down, side, mid] = [u.hrDown.value, u.hrSide.value, u.hrMid.value], face = faceOf.crossVectors(down, side);
	const up = mid.dot(down) - u.hrSpan.value.x + at * u.hrSpan.value.y;
	return out.set(side.x, side.y, side.z, -mid.dot(side), -down.x, -down.y, -down.z, up, face.x, face.y, face.z, -mid.dot(face), 0, 0, 0, 1);
}
const faceOf = new THREE.Vector3();

/** what a corner hands on, and what a pixel does with it before anything asks for the hair's colour */
export const HAND_VARY = '#ifdef HS_HAND\ncentroid varying vec4 vHsHand;\n#endif\n';
export const HAND_BODY = '\n#ifdef HS_HAND\nmaterial.diffuseColor = material.diffuseColor * (1.0 - vHsHand.a) + vHsHand.rgb;\n#endif\n';
/** hmTop: a corner goes along the line of sight, so it stays at the same place in the picture, but in front of the locks that lay over it. One edge more than the other: flat, it came through the next lock in a straight line across, a square end.
 * Only where there are layers: a corner's place that hangs on its colour is worked out twice by a phone, whose first pass asks for the places alone */
export const HAND_TOP = '#ifdef HS_LAYERS\nif (hmTop > 0.0 && !hsGone && !isOrthographic) gl_Position = projectionMatrix * vec4(mvPosition.xyz * (1.0 - hmTop * (1.0 + 0.4 * hsK.y) * min(0.3, 0.2 * hsTall / length(mvPosition.xyz))), 1.0);\n#endif';
/** @param {string} call */
export const handOut = (call) => `\n#ifdef HS_HAND\nvHsHand = ${call};\n${HAND_TOP}\n#endif\n`;

/** nothing by hand; every head without colours shares it */
export const NO_MAP = new THREE.DataTexture(new Uint8Array(4), 1, 1);
NO_MAP.magFilter = NO_MAP.minFilter = THREE.LinearFilter; // as the real ones have it: the Cinematic view swaps one for the other
NO_MAP.needsUpdate = true;
/** Does a head need the programs that read colours? It has some, or its record says so and they are still on their way (`has`) @param {any} at its hrMapAt or hsMapAt */
export const wantsHand = (at) => !!at && (!!at.has || at.value.x > 0.5);
/** Which of the programs that read colours a head needs: 0 = none, 1 = the first layer alone, 2 = all of them. Its record says it before its picture is there
 * ('h2.' = more than the first layer, hairMap.js writeMap) @param {string | null | undefined} map @param {number} [x] its hrMapAt.x or hsMapAt.x */
export const handLevel = (map, x = 0) => (x > 1.5 || map?.startsWith('h2.') ? 2 : x > 0.5 || map ? 1 : 0);
/** the define that says a level is there; laid = a scalp under strands @param {number} level @param {boolean} [laid] */
export const handName = (level, laid = false) => (level < 2 ? 'HS_HAND' : laid ? 'HS_LAID' : 'HS_LAYERS');
/** a material's defines with that level's @param {any} defines @param {number} level @param {boolean} [laid] */
export function handDefines(defines, level, laid = false) {
	const own = { ...defines, ...(level > 0 && { HS_HAND: '' }), ...(level > 1 && { [handName(level, laid)]: '' }) };
	if (level > 1) delete own[handName(level, !laid)];
	return own;
}
/** what a head's scalp and strands read; the look at the tree fills it in (hairRuntime.js) */
export const handUniforms = () => ({ hrMap: { value: NO_MAP }, hrLaid: { value: NO_MAP }, hrMapAt: { value: new THREE.Vector3(0, 0.5, 1) } });
