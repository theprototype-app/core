// How cloth LOOKS up close (loaded with softRuntime.js, never at boot): the weave and its uneven yarns, fine creases
// between the simulated folds, light that comes through from behind, and a torn edge that comes apart into its own
// yarns. All in the shader of the drawn sheet; the object's material is not touched, so nothing here is saved or sent.
//
// The drawn material INHERITS from the object's (Object.create): a colour, map or wetness changed on the object shows
// at once and there is nothing to keep in step. It has its own id, listeners and program.
import * as THREE from 'three';
import { FABRICS } from './clothCore.js';

/** weave = metres from yarn to yarn (0 = none), yarn = how uneven, crease = depth of the fine creases, through = light let through at the fabric's own weight, fuzz = the soft rim
 * @type {Record<string, {weave: number, yarn: number, crease: number, through: number, fuzz: number}>} */
const LOOKS = {
	silk: { weave: 0.0011, yarn: 0.04, crease: 0.9, through: 0.55, fuzz: 0.05 },
	cotton: { weave: 0.0017, yarn: 0.07, crease: 1.3, through: 0.5, fuzz: 0.2 },
	canvas: { weave: 0.0021, yarn: 0.07, crease: 0.85, through: 0.22, fuzz: 0.12 },
	leather: { weave: 0, yarn: 0, crease: 0.4, through: 0.04, fuzz: 0 },
	rubber: { weave: 0, yarn: 0, crease: 0, through: 0.02, fuzz: 0 }
};

const VERT_PARS = /* glsl */ `
attribute float tpFray;
attribute vec4 tpPull;
varying vec3 tpCloth;
varying vec4 tpTaut;
uniform vec2 tpClothSize;
`;
const PARS = /* glsl */ `
varying vec3 tpCloth; // metres along the cloth's u and v, 1 on a torn edge falling to 0 a cell in, -1 on a thread
varying vec4 tpTaut; // the pull in the cloth (along u, between, along v: a line has a direction and no sign), how frayed it is here
uniform vec4 tpClothA; // yarn pitch, unevenness, crease, light through
uniform vec4 tpClothB; // fuzz, half the metres from a torn edge to where tpCloth.z is 0, how far it frays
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
// where it is pulled it creases along the pull, out from what holds it and from the ends of its tears
float tpPulled(vec2 p) {
	float all = tpTaut.x + tpTaut.z;
	if (all < 0.03) return 0.0;
	float sum = 0.0, h = 0.0;
	for (int k = 0; k < 6; k++) {
		float turn = float(k) * 0.5235988;
		vec2 e = vec2(cos(turn), sin(turn));
		float w = max(0.0, dot(tpTaut.xyz, vec3(e.x * e.x, 2.0 * e.x * e.y, e.y * e.y)) / all - 0.72);
		if (w <= 0.0) continue;
		vec2 q = vec2(p.x * e.y - p.y * e.x, dot(p, e));
		q.x += (tpCN(p * 6.0 + float(k) * 7.0) - 0.5) * 0.05;
		float a = 1.0 - abs(2.0 * tpCN(q * vec2(17.0, 1.6) + float(k) * 11.0) - 1.0);
		float b = 1.0 - abs(2.0 * tpCN(q * vec2(41.0, 3.4) + float(k) * 5.0) - 1.0);
		h += w * (a * a * 0.011 + b * b * 0.0032);
		sum += w;
	}
	return sum > 0.0 ? h / max(sum, 0.12) * min(1.0, all * (2.0 - min(1.0, all))) : 0.0;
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
	// (from farther off in thicker groups: a fringe is seen as far as its cloth is)
	float pitch = tpClothA.x * 2.0 * exp2(max(0.0, ceil(log2(tpPx * 2.6 / (tpClothA.x * 2.0)))));
	// long clean runs that wander, then a frayed stretch: the loose threads hang where it is frayed
	float run = smoothstep(0.42, 0.85, tpTaut.w + (tpCN(tpAt * 20.0) - 0.5) * 0.2);
	float deep = (1.0 - tpCloth.z) * tpClothB.y * 2.0;
	if (tpCloth.z > 0.0) {
		// long slow waves in one place, small nicks in another, nearly straight in a third: never the same wave twice
		float wander = tpCN(tpAt * 4.3 + 3.0) * 0.6 + tpCN(tpAt * 15.0) * 0.5 * tpCN(tpAt * 3.1 + 8.0) + tpCN(tpAt * 47.0) * 0.3 * tpCN(tpAt * 5.0 + 21.0);
		deep -= tpClothB.y * (0.85 - 0.45 * run) * smoothstep(0.15, 0.85, wander);
		if (deep < 0.0) discard;
	}
	float reach = tpClothB.z * (0.1 + 0.3 * tpCN(tpAt * 60.0) * tpCN(tpAt * 9.0 + 2.0) + run * (0.15 + 0.9 * tpCN(tpAt * 26.0) * tpCN(tpAt * 7.0 + 5.0) + 0.3 * tpCN(tpAt * 90.0)));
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
		// very far away: a rough line, not a shimmer
		if (tpPx > 0.006) kept = true;
		if (!kept) discard;
		diffuseColor.rgb = mix(diffuseColor.rgb, vec3(dot(diffuseColor.rgb, vec3(0.3333))) * 1.25, 0.22 * (1.0 - deep / reach)); // dry broken fibre is paler
	}
	else if (tpCloth.z > 0.0 && deep < reach * 2.2 && tpPx < 0.006) {
		// and behind the fringe the weave has opened up
		vec2 gap = abs(fract(tpAt.yx / pitch + vec2(tpCN(tpAt.yx * 190.0), tpCN(tpAt.xy * 190.0 + 7.0)) * 0.9) - 0.5);
		if (min(gap.x, gap.y) > 0.36 + 0.14 * (deep / reach - 1.0) / 1.2) discard;
	}
	// slubs: some yarns are thicker or took the dye differently, each for a stretch of its length
	vec2 yarn = floor(tpAt / (tpClothA.x * 1.5));
	float slub = tpCN(vec2(tpAt.x * 5.0 + tpCH(yarn.yy) * 40.0, yarn.y)) + tpCN(vec2(yarn.x, tpAt.y * 5.0 + tpCH(yarn.xx + 3.0) * 40.0));
	slub = mix(slub, 1.0, smoothstep(tpClothA.x * 0.8, tpClothA.x * 3.0, tpPx));
	float wash = tpCN(tpAt * 2.3) * 0.6 + tpCN(tpAt * 9.0) * 0.4;
	diffuseColor.rgb *= 1.0 + tpClothA.y * ((slub - 1.0) * 1.3 + (wash - 0.5) * 3.4);
	// round a tear it is worn pale and a little dirty
	float worn = max(tpCloth.z, 0.0);
	diffuseColor.rgb = mix(diffuseColor.rgb, vec3(dot(diffuseColor.rgb, vec3(0.3333))) * vec3(1.12, 1.05, 0.94), 0.3 * worn * worn * tpCN(tpAt * 14.0));
	diffuseColor.rgb *= 1.0 - 0.3 * worn * smoothstep(0.55, 0.85, tpCN(tpAt * 6.0 + 40.0));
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
	float taut = min(1.0, tpTaut.x + tpTaut.z);
	vec2 slope = vec2(tpCrease(tpAt + vec2(e, 0.0)) - h0, tpCrease(tpAt + vec2(0.0, e)) - h0) / e * tpClothA.z * (1.0 - 0.5 * taut) * near;
	float p0 = tpPulled(tpAt);
	slope += vec2(tpPulled(tpAt + vec2(e, 0.0)) - p0, tpPulled(tpAt + vec2(0.0, e)) - p0) / e * tpClothB.w * near;
	// little light gets down between two of them, and that shows in the shade too
	diffuseColor.rgb *= 1.0 - 0.42 * taut * near * (1.0 - smoothstep(0.0, 0.007, p0));
	diffuseColor.rgb *= 1.0 - 0.34 * near * min(1.0, tpClothA.z) * (1.0 - smoothstep(0.004, 0.03, h0));
	if (tpCloth.z > 0.0) {
		// a tear puckers: the threads that let go pulled it up in small folds, and its last bit bends away
		float hold = tpCloth.z * tpCloth.z * near;
		vec2 q = tpAt * 38.0;
		float u0 = tpCN(q);
		slope += vec2(tpCN(q + vec2(0.15, 0.0)) - u0, tpCN(q + vec2(0.0, 0.15)) - u0) / 0.15 * 0.5 * hold;
		diffuseColor.rgb *= 1.0 - 0.3 * hold * (1.0 - smoothstep(0.1, 0.5, u0));
	}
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
	// what is marked on this one alone (rain) counts on top of the object's own changes, which must keep reaching it
	let more = 0;
	Object.defineProperty(m, 'version', { get: () => source.version + more, set: (v) => (more = v - source.version), configurable: true });
	// marks (rain, deep relief) made on this one hold until the object's own change; then those are the ones, and the next scan marks again
	/** @type {any} */
	let marks = null;
	let since = 0;
	Object.defineProperty(m, 'defines', { get: () => (marks && since === source.version ? marks : source.defines), set: (v) => ([marks, since] = [v, source.version]), configurable: true });
	own('onBeforeCompile', (/** @type {any} */ shader, /** @type {any} */ renderer) => {
		source.onBeforeCompile?.call(m, shader, renderer);
		Object.assign(shader.uniforms, uni);
		shader.vertexShader = shader.vertexShader
			.replace('#include <common>', '#include <common>' + VERT_PARS)
			.replace('#include <begin_vertex>', '#include <begin_vertex>\n\ttpCloth = vec3(uv * tpClothSize, tpFray);\n\ttpTaut = tpPull;');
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
		/** @param {number[]} size metres one uv covers @param {number} rim metres @param {number} fray 0..1 @param {number} [weight] kg a square metre */
		measure(size, rim, fray, weight) {
			const own = FABRICS[/** @type {keyof typeof FABRICS} */ (fabric)]?.weight ?? 0;
			uni.tpClothA.value.w = Math.min(0.8, (k?.through ?? 0) * Math.exp(3 * (own - (weight ?? own))));
			uni.tpClothSize.value.set(size[0], size[1]);
			uni.tpClothB.value.set(k?.fuzz ?? 0, rim, Math.min(rim, 0.012 + 0.03 * fray), (k?.crease ?? 0) * 1.2);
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

/**
 * How each bit of a sheet is pulled, made ready once per sheet: the way from its shape to its stretch.
 * @param {ArrayLike<number>} tris @param {number} count particles @param {(corner: number) => number[]} uvAt @param {number[]} size metres one uv covers
 */
export function pullPlan(tris, count, uvAt, size) {
	const inv = new Float32Array((tris.length / 3) * 4);
	const share = new Float32Array(count);
	for (let t = 0, k = 0; t + 2 < tris.length; t += 3, k += 4) {
		const [A, B, C] = [uvAt(t), uvAt(t + 1), uvAt(t + 2)];
		const [bu, bv, cu, cv] = [(B[0] - A[0]) * size[0], (B[1] - A[1]) * size[1], (C[0] - A[0]) * size[0], (C[1] - A[1]) * size[1]];
		const det = bu * cv - bv * cu;
		if (Math.abs(det) < 1e-12) continue;
		inv.set([cv / det, -bv / det, -cu / det, bu / det], k);
		for (let q = 0; q < 3; q++) share[tris[t + q]]++;
	}
	return { tris, inv, share, out: new Float32Array(count * 3), raw: new Float32Array(count * 3), each: new Float32Array(tris.length) };
}
/** pull below this is a sheet that only hangs, and this much more is as creased as it gets */
const SLACK = 0.02;
const TAUT = 0.09;
/**
 * The pull at every particle: a direction (without a sign) times 0..1, as the three numbers of a symmetric tensor.
 * What counts is how much more it is stretched one way than across, so a stretchy silk is not all creases.
 * @param {ReturnType<typeof pullPlan>} plan @param {ArrayLike<number>} p particles, world
 */
export function pullOf(plan, p) {
	const { tris, inv, share, raw, each, out } = plan;
	raw.fill(0);
	let [sum, many] = [0, 0];
	for (let t = 0, k = 0; t + 2 < tris.length; t += 3, k += 4) {
		const [i0, i1, i2, i3] = [inv[k], inv[k + 1], inv[k + 2], inv[k + 3]];
		const [a, b, c] = [tris[t] * 3, tris[t + 1] * 3, tris[t + 2] * 3];
		let xx = 0;
		let xy = 0;
		let yy = 0;
		for (let q = 0; q < 3; q++) {
			const e = p[b + q] - p[a + q];
			const f = p[c + q] - p[a + q];
			const u = e * i0 + f * i1;
			const v = e * i2 + f * i3;
			xx += u * u;
			xy += u * v;
			yy += v * v;
		}
		const mid = (xx + yy) / 2;
		const half = Math.sqrt(((xx - yy) / 2) ** 2 + xy * xy);
		const more = Math.sqrt(mid + half) - Math.sqrt(Math.max(0, mid - half));
		// how much, then the direction as cos 2a and sin 2a
		each[t] = more;
		each[t + 1] = half > 1e-9 ? (xx - yy) / 2 / half : 0;
		each[t + 2] = half > 1e-9 ? xy / half : 0;
		if (mid > 0) (sum += more), many++;
	}
	const top = Math.max(TAUT, (sum / Math.max(1, many)) * 1.6) - SLACK;
	for (let t = 0; t + 2 < tris.length; t += 3) {
		const w = Math.min(1, (each[t] - SLACK) / top) / 2;
		if (!(w > 0)) continue;
		const xx = w * (1 + each[t + 1]);
		const xy = w * each[t + 2];
		const yy = w * (1 - each[t + 1]);
		for (let j = 0; j < 3; j++) {
			const i = tris[t + j];
			raw[i * 3] += xx / share[i];
			raw[i * 3 + 1] += xy / share[i];
			raw[i * 3 + 2] += yy / share[i];
		}
	}
	// evened out once over the neighbours: a crease does not stop at a triangle
	out.fill(0);
	for (let t = 0; t + 2 < tris.length; t += 3)
		for (let q = 0; q < 3; q++) {
			const m = (raw[tris[t] * 3 + q] + raw[tris[t + 1] * 3 + q] + raw[tris[t + 2] * 3 + q]) / 3;
			for (let j = 0; j < 3; j++) out[tris[t + j] * 3 + q] += m / (share[tris[t + j]] || 1);
		}
	return out;
}

/**
 * The pull at every drawn vertex, four numbers each (the fourth, how frayed it is there, stays as it is).
 * @param {{count: number, back?: boolean, spot?: ArrayLike<number>, grid?: {nu: number, nv: number} | null, of?: ArrayLike<number> | null}} d
 * count = vertices of one side; spot = the two particles each is between (threads come after those and have no pull)
 * @param {ArrayLike<number>} got pullOf @param {{[i: number]: number}} to
 */
export function writePull(d, got, to) {
	const mu = d.grid && !d.spot ? d.grid.nu * 2 - 1 : 0;
	const n = d.spot ? d.spot.length / 3 : d.count;
	for (let v = 0; v < n; v++) {
		let a = v;
		let b = v;
		if (d.spot) {
			a = d.spot[v * 3];
			b = d.spot[v * 3 + 1];
		} else if (mu && d.grid) {
			const [i, j] = [v % mu, (v / mu) | 0];
			a = (j >> 1) * d.grid.nu + (i >> 1);
			b = ((j + 1) >> 1) * d.grid.nu + ((i + 1) >> 1);
		} else if (d.of) a = b = d.of[v];
		for (let q = 0; q < 3; q++) {
			const x = (got[a * 3 + q] + got[b * 3 + q]) / 2;
			to[v * 4 + q] = x;
			if (d.back) to[(d.count + v) * 4 + q] = x;
		}
	}
}
