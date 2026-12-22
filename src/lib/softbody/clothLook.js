// How cloth LOOKS up close (loaded with softRuntime.js, never at boot): the weave and its uneven yarns, fine creases
// between the simulated folds, light that comes through from behind, and a torn edge that comes apart into its own
// yarns. All in the shader of the drawn sheet; the object's material is not touched, so nothing here is saved or sent.
//
// The drawn material INHERITS from the object's (Object.create): a colour, map or wetness changed on the object shows
// at once and there is nothing to keep in step. It has its own id, listeners and program.
import * as THREE from 'three';

/** weave = metres from yarn to yarn (0 = none), yarn = how uneven, crease = depth of the fine creases, through = light let through, fuzz = the soft rim
 * @type {Record<string, {weave: number, yarn: number, crease: number, through: number, fuzz: number}>} */
const LOOKS = {
	silk: { weave: 0.0009, yarn: 0.03, crease: 0.6, through: 0.55, fuzz: 0.05 },
	cotton: { weave: 0.0016, yarn: 0.07, crease: 0.85, through: 0.5, fuzz: 0.2 },
	canvas: { weave: 0.0026, yarn: 0.09, crease: 0.5, through: 0.22, fuzz: 0.12 },
	leather: { weave: 0, yarn: 0, crease: 0.4, through: 0, fuzz: 0 }
};

const VERT_PARS = /* glsl */ `
attribute float tpFray;
varying vec3 tpCloth;
uniform vec2 tpClothSize;
`;
const PARS = /* glsl */ `
varying vec3 tpCloth; // metres along the cloth's u and v, 1 on a torn edge falling to 0 half a cell in, -1 on a thread
uniform vec4 tpClothA; // yarn pitch, unevenness, crease, light through
uniform vec4 tpClothB; // fuzz, metres from a torn edge to where tpCloth.z is 0, how far it frays
float tpCH(vec2 p) {
	vec3 q = fract(vec3(p.xyx) * 0.1031);
	q += dot(q, q.yzx + 33.33);
	return fract((q.x + q.y) * q.z);
}
float tpCN(vec2 p) {
	vec2 i = floor(p), f = fract(p);
	f = f * f * (3.0 - 2.0 * f);
	return mix(mix(tpCH(i), tpCH(i + vec2(1, 0)), f.x), mix(tpCH(i + vec2(0, 1)), tpCH(i + vec2(1, 1)), f.x), f.y);
}
#ifndef TP_CLOTH_LOW
// soft creases: long the way cloth hangs, a few sharp ones across them
float tpCrease(vec2 p) {
	vec2 bend = vec2(tpCN(p * 3.1), tpCN(p * 3.1 + 17.0)) - 0.5;
	float a = tpCN(p * vec2(19.0, 4.5) + bend * 3.0);
	float b = 1.0 - abs(2.0 * tpCN(p * vec2(9.0, 4.0) + bend * 1.6 + 9.0) - 1.0);
	float c = tpCN(p * 46.0 + bend * 6.0);
	// broad soft folds the simulation is too coarse for, deeper in some places than in others
	float d = tpCN(p * vec2(8.0, 1.3) + bend * 1.2 + 31.0) * (0.3 + 1.4 * tpCN(p * 1.7 + 4.0));
	return d * 0.035 + a * 0.008 + b * b * 0.0026 + c * 0.0014;
}
#endif
`;
/** after <color_fragment>: what is left of a torn edge, and the yarns' own shades */
const COLOR = /* glsl */ `
#ifndef TP_CLOTH_LOW
// thinner than a pixel a thread is a row of dots: from there on the edge itself is enough
if (tpCloth.z < -0.5 && length(dFdx(vViewPosition)) > 0.0032) discard;
vec2 tpAt = tpCloth.xy;
vec2 tpWide = fwidth(tpAt);
float tpPx = max(max(tpWide.x, tpWide.y), 1e-6);
if (tpClothA.x > 0.0) {
	// yarns come loose in groups, or they would be thinner than a pixel
	float pitch = tpClothA.x * 2.0;
	float deep = (1.0 - tpCloth.z) * tpClothB.y;
	float reach = tpClothB.z * (0.12 + 2.0 * tpCN(tpAt * 26.0) * smoothstep(0.25, 0.8, tpCN(tpAt * 7.0 + 5.0)) + 0.35 * tpCN(tpAt * 90.0));
	if (tpCloth.z > 0.0 && deep < reach) {
		// which way is out, in the cloth's own directions
		vec2 dx = vec2(dFdx(tpAt.x), dFdy(tpAt.x)), dy = vec2(dFdx(tpAt.y), dFdy(tpAt.y)), dz = vec2(dFdx(tpCloth.z), dFdy(tpCloth.z));
		vec2 out2 = abs(vec2(dz.x * dy.y - dz.y * dy.x, dx.x * dz.y - dx.y * dz.x));
		out2 /= max(length(out2), 1e-9);
		vec2 wob = vec2(tpCN(tpAt.yx * 190.0), tpCN(tpAt.xy * 190.0 + 7.0)) * 0.9;
		vec2 g = tpAt.yx / pitch + wob; // x: which weft yarn (it runs along u), y: which warp yarn
		vec2 id = floor(g);
		vec2 far = abs(fract(g) - 0.5);
		vec2 from = vec2(tpCH(vec2(id.x, 3.0)), tpCH(vec2(id.y, 8.0)));
		// a yarn that points out stays, some longer than others; one that runs along the edge falls out
		vec2 starts = reach * mix(vec2(1.0), from, smoothstep(0.35, 0.8, out2));
		vec2 body = vec2(0.3) * smoothstep(starts - 0.001, starts + 0.004, vec2(deep));
		bool kept = far.x < body.x || far.y < body.y;
		// from far away: a rough line, not a shimmer
		float grain = tpCH(floor(tpAt / max(tpPx * 1.5, pitch)));
		if (tpPx > pitch * 0.45) kept = deep > reach * (0.35 + 0.35 * grain * (1.0 - smoothstep(pitch * 0.6, pitch * 1.5, tpPx)));
		if (!kept) discard;
		diffuseColor.rgb *= 1.0 + 0.16 * (1.0 - deep / reach); // dry broken fibre is paler
	}
	else if (tpCloth.z > 0.0 && deep < reach * 2.2 && tpPx < pitch * 0.45) {
		// and behind the fringe the weave has opened up
		vec2 gap = abs(fract(tpAt.yx / pitch + vec2(tpCN(tpAt.yx * 190.0), tpCN(tpAt.xy * 190.0 + 7.0)) * 0.9) - 0.5);
		if (min(gap.x, gap.y) > 0.36 + 0.14 * (deep / reach - 1.0) / 1.2) discard;
	}
	// slubs: some yarns are thicker or took the dye differently, each for a stretch of its length
	vec2 yarn = floor(tpAt / (tpClothA.x * 1.5));
	float slub = tpCN(vec2(tpAt.x * 5.0 + tpCH(yarn.yy) * 40.0, yarn.y)) + tpCN(vec2(yarn.x, tpAt.y * 5.0 + tpCH(yarn.xx + 3.0) * 40.0));
	slub = mix(slub, 1.0, smoothstep(tpClothA.x * 0.8, tpClothA.x * 3.0, tpPx));
	float wash = tpCN(tpAt * 2.3) * 0.6 + tpCN(tpAt * 9.0) * 0.4;
	diffuseColor.rgb *= 1.0 + tpClothA.y * ((slub - 1.0) * 1.3 + (wash - 0.5) * 2.2);
	// round a tear it is worn pale and a little dirty
	diffuseColor.rgb *= 1.0 + 0.22 * max(tpCloth.z, 0.0) * (tpCN(tpAt * 14.0) - 0.35);
}
#endif
`;
/** after <normal_fragment_maps>: a height in metres becomes a slope */
const NORMAL = /* glsl */ `
#ifndef TP_CLOTH_LOW
{
	float near = 1.0 - smoothstep(0.008, 0.03, tpPx);
	float e = max(0.0012, tpPx);
	float h0 = tpCrease(tpAt);
	vec2 slope = vec2(tpCrease(tpAt + vec2(e, 0.0)) - h0, tpCrease(tpAt + vec2(0.0, e)) - h0) / e * tpClothA.z * near;
	if (tpClothA.x > 0.0) {
		// over and under
		vec2 w = tpAt / tpClothA.x;
		float show = 1.0 - smoothstep(0.22, 0.5, tpPx / tpClothA.x);
		vec2 turn = floor(w);
		float up = mod(turn.x + turn.y, 2.0);
		vec2 round2 = cos(fract(w) * PI);
		slope -= round2 * vec2(up, 1.0 - up) * 0.55 * show;
		// the small dark gaps where four yarns meet
		vec2 meet = abs(fract(w) - 0.5) * 2.0;
		diffuseColor.rgb *= 1.0 - 0.45 * show * smoothstep(0.72, 0.98, min(meet.x, meet.y));
		diffuseColor.rgb *= 1.0 - 0.2 * show * (1.0 - sin(fract(w.x) * PI) * sin(fract(w.y) * PI));
	}
	// the directions of u and v on screen
	vec3 px = dFdx(vViewPosition), py = dFdy(vViewPosition);
	vec2 ux = dFdx(tpAt), uy = dFdy(tpAt);
	float det = ux.x * uy.y - ux.y * uy.x;
	if (abs(det) > 1e-14) {
		vec3 tu = -(px * uy.y - py * ux.y) / det;
		vec3 tv = -(py * ux.x - px * uy.x) / det;
		tu -= normal * dot(tu, normal);
		tv -= normal * dot(tv, normal);
		vec3 bent = normal - clamp(slope.x, -1.2, 1.2) * tu / max(length(tu), 1e-5) - clamp(slope.y, -1.2, 1.2) * tv / max(length(tv), 1e-5);
		normal = normalize(bent);
	}
}
#endif
`;
/** three's own light, and what comes through from the other side */
const LIGHT = /* glsl */ `
#ifdef RE_Direct
void tpClothDirect(const in IncidentLight directLight, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in PhysicalMaterial material, inout ReflectedLight reflectedLight) {
	RE_Direct_Physical(directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight);
	if (tpCloth.z < -0.5) {
		// a thread is round: it has a lit side whichever way its ribbon turns
		reflectedLight.directDiffuse = max(reflectedLight.directDiffuse, 0.55 * directLight.color * material.diffuseColor);
		return;
	}
	float nl = dot(geometryNormal, directLight.direction);
	// it passes the dye, so it comes out deeper in colour
	vec3 dyed = material.diffuseColor * sqrt(max(material.diffuseColor, vec3(0.0)));
	reflectedLight.directDiffuse += tpClothA.w * (0.4 + 1.25 * smoothstep(-0.4, 0.8, -nl)) * directLight.color * dyed * RECIPROCAL_PI * PI;
	float rim = 1.0 - saturate(dot(geometryNormal, geometryViewDir));
	reflectedLight.directDiffuse += tpClothB.x * rim * rim * rim * saturate(nl * 0.7 + 0.3) * directLight.color * material.diffuseColor;
}
#undef RE_Direct
#define RE_Direct tpClothDirect
#endif
`;

/** what the object's own hooks do comes first @param {any} source @param {any} uni @param {boolean} low */
function dress(source, uni, low) {
	const m = Object.create(source);
	const own = (/** @type {string} */ key, /** @type {any} */ value) => Object.defineProperty(m, key, { value, writable: true, configurable: true, enumerable: false });
	own('id', new THREE.Material().id);
	own('uuid', THREE.MathUtils.generateUUID());
	own('_listeners', undefined);
	own('onBeforeCompile', (/** @type {any} */ shader, /** @type {any} */ renderer) => {
		source.onBeforeCompile?.call(m, shader, renderer);
		Object.assign(shader.uniforms, uni);
		shader.vertexShader = shader.vertexShader
			.replace('#include <common>', '#include <common>' + VERT_PARS)
			.replace('#include <begin_vertex>', '#include <begin_vertex>\n\ttpCloth = vec3(uv * tpClothSize, tpFray);');
		shader.fragmentShader = shader.fragmentShader
			.replace('#include <common>', (low ? '#define TP_CLOTH_LOW\n' : '') + '#include <common>' + PARS)
			.replace('#include <color_fragment>', '#include <color_fragment>' + COLOR)
			.replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>' + NORMAL)
			.replace('#include <lights_physical_pars_fragment>', '#include <lights_physical_pars_fragment>' + LIGHT);
	});
	own('customProgramCacheKey', () => (source.customProgramCacheKey?.() ?? '') + '|cloth' + (low ? '-low' : ''));
	return m;
}

/**
 * The materials a drawn sheet uses instead of its object's.
 * @param {string} fabric @param {boolean} low
 */
export function clothLook(fabric, low) {
	const k = LOOKS[fabric];
	/** @type {Map<any, any>} */
	const made = new Map();
	const uni = {
		tpClothSize: { value: new THREE.Vector2(1, 1) },
		tpClothA: { value: new THREE.Vector4() },
		tpClothB: { value: new THREE.Vector4() }
	};
	if (k) uni.tpClothA.value.set(k.weave, k.yarn, k.crease, k.through);
	/** @param {any} source */
	const one = (source) => {
		if (!k || !source?.isMeshStandardMaterial || source.wireframe) return source;
		let m = made.get(source);
		if (!m) made.set(source, (m = dress(source, uni, low)));
		return m;
	};
	return {
		/** @param {number[]} size metres one uv covers @param {number} rim metres @param {number} fray 0..1 */
		measure(size, rim, fray) {
			uni.tpClothSize.value.set(size[0], size[1]);
			uni.tpClothB.value.set(k?.fuzz ?? 0, rim, Math.min(rim, 0.008 + 0.03 * fray), 0);
		},
		/** @param {any} source a material or a list of them */
		of(source) {
			if (!Array.isArray(source)) return one(source);
			if (made.get(source)?.every((/** @type {any} */ m, /** @type {number} */ i) => m === one(source[i])) && made.get(source).length === source.length) return made.get(source);
			const list = source.map(one);
			made.set(source, list);
			return list;
		},
		/** lets the programs go; the object's own material stays as it is */
		dispose() {
			for (const m of made.values()) if (!Array.isArray(m)) THREE.EventDispatcher.prototype.dispatchEvent.call(m, { type: 'dispose' });
			made.clear();
		}
	};
}

/**
 * How many metres one unit of u and one of v are on this sheet, on average.
 * @param {ArrayLike<number>} p particles, metres @param {ArrayLike<number>} tris @param {(corner: number) => number[]} uvAt
 */
export function uvMetres(p, tris, uvAt) {
	let [su, sv, area] = [0, 0, 0];
	for (let t = 0; t + 2 < tris.length; t += 3) {
		const [a, b, c] = [tris[t] * 3, tris[t + 1] * 3, tris[t + 2] * 3];
		const [A, B, C] = [uvAt(t), uvAt(t + 1), uvAt(t + 2)];
		const [bu, bv, cu, cv] = [B[0] - A[0], B[1] - A[1], C[0] - A[0], C[1] - A[1]];
		const det = bu * cv - bv * cu;
		const w = Math.abs(det);
		if (w < 1e-12) continue;
		let [lu, lv] = [0, 0];
		for (let q = 0; q < 3; q++) {
			const [e, f] = [p[b + q] - p[a + q], p[c + q] - p[a + q]];
			lu += ((e * cv - f * bv) / det) ** 2;
			lv += ((f * bu - e * cu) / det) ** 2;
		}
		su += Math.sqrt(lu) * w;
		sv += Math.sqrt(lv) * w;
		area += w;
	}
	return area ? [su / area, sv / area] : [1, 1];
}
