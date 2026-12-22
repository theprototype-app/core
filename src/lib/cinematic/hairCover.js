// LONG HAIR IN THE CINEMATIC VIEW (lazy: the view's chunk): hair/hairShader.js strandVertex as TSL nodes on the strands' own
// material, which the standard view never reads. Same guides, same strands, same places. The light is this view's own
// lobe on a normal that faces the eye along the strand, so the shine runs across the hair as it does there; the coloured
// second highlight is not drawn here, and no light comes through the strands: their colour is lifted instead.

/** @param {{ W: any, T: any }} o three/webgpu, three/tsl @param {Record<string, { value: any }>} u hairStrands.js uniforms
 * @returns {{ positionNode: any, normalNode: any, colorNode: any, roughnessNode: any }} */
export function strandNodes({ T }, u) {
	const {
		Fn, uniform, attribute, textureLoad, varying, select, int, ivec2, float, vec2, vec3, mat3, mix, clamp, pow, exp, sin, cos, sqrt, dot, max, min,
		smoothstep, fract, cross, length, normalize, positionGeometry, cameraPosition, cameraViewMatrix, instanceIndex, materialColor
	} = T;
	const [form, view, a, b] = [u.hsForm, u.hsView, u.hrA, u.hrB].map((x) => uniform(x.value));
	const lockWide = uniform(1).onRenderUpdate(() => u.hsLock.value);
	const wet = uniform(0).onRenderUpdate(() => u.hsWet.value);
	const [root, out, lock, guide, blend, rand, tuftOf] = [['aRoot', 'vec3'], ['aOut', 'vec3'], ['aLock', 'vec3'], ['aGuide', 'vec3'], ['aBlend', 'vec3'], ['aRand', 'vec4'], ['aTuft', 'vec4']].map(([n, t]) => attribute(n, t));
	const across = positionGeometry.x;
	const t = positionGeometry.y.div(view.y);
	const last = int(view.y.add(0.5));
	const k = int(positionGeometry.y.add(0.5));
	const row = (/** @type {any} */ g) => int(g.add(0.5));
	const cell = (/** @type {any} */ x, /** @type {any} */ y) => textureLoad(u.hsTex.value, ivec2(x, y)).xyz;
	/** guides that part share no hair @param {any} g */
	const together = (g) => {
		const near = row(guide.x);
		const size = length(cell(int(1), near).sub(cell(int(0), near))).mul(view.y);
		return float(1).sub(smoothstep(1.4, 2.4, length(cell(last, g).sub(cell(last, near))).div(length(cell(int(0), g).sub(cell(int(0), near))).add(size.mul(0.06)))));
	};

	const tangent = varying(vec3(0, 1, 0), 'vHairT');
	const outward = varying(vec3(0, 1, 0), 'vHairN');
	const under = varying(float(1), 'vHairD');

	const loose = rand.x.greaterThan(0.96);
	const bed = rand.w.lessThan(0.3).and(blend.z.greaterThan(0.85));
	const positionNode = Fn(() => {
		const share = blend.xy.mul(vec2(together(row(guide.y)), together(row(guide.z)))).toVar();
		const at = (/** @type {any} */ i) => cell(i, row(guide.x)).mul(float(1).sub(share.x).sub(share.y)).add(cell(i, row(guide.y)).mul(share.x)).add(cell(i, row(guide.z)).mul(share.y));
		const M = mat3(cell(last.add(1), row(guide.x)), cell(last.add(2), row(guide.x)), cell(last.add(3), row(guide.x)));
		const start = at(int(0)).toVar();
		const off = cell(int(0), row(guide.x)).add(M.mul(root)).sub(start).toVar();
		const up = normalize(M.mul(out)).toVar();
		const T1 = normalize(at(min(k.add(1), last)).sub(at(max(k.sub(1), int(0)))).add(up.mul(1e-6))).toVar();
		const reach = length(at(int(1)).sub(start)).mul(view.y);
		const soak = wet.mul(float(1).sub(smoothstep(0.85, 0.95, view.w)));
		const tuft = M.mul(tuftOf.xyz).toVar();
		const rest = M.mul(lock).sub(tuft).toVar();
		const pull = mix(view.w.mul(smoothstep(0, 0.7, t)).mul(select(loose, 0.15, 1)), smoothstep(0, 0.3, t).mul(t.mul(0.24).add(0.72)), soak).mul(mix(mix(0.8, 0.98, smoothstep(0.85, 0.95, view.w)), min(1, reach.mul(0.17).div(max(length(rest), 1e-5))).mul(0.65), soak));
		const gather = min(0.97, mix(view.w.mul(1.2).mul(smoothstep(0, 0.55, t)).mul(select(loose, 0.15, 1)), t.mul(0.22).add(0.75).mul(smoothstep(0, 0.3, t)).mul(min(1, reach.mul(0.3).div(max(length(tuft), 1e-5)))), soak));
		const high = select(bed, 0.05, select(loose, 1.15, rand.y.mul(0.6).add(rand.w.mul(0.3)).add(0.12))).toVar();
		const puff = form.y.mul(float(1).sub(wet.mul(0.93))).mul(select(bed.or(loose), high, high.mul(0.35).add(0.4)));
		/** short soaked hair cannot reach the middle of its lock @param {any} v */
		const within = (v) => min(1, reach.mul(0.17).div(max(length(v), 1e-5)));
		off.mulAssign(float(1).sub(soak.mul(0.7).mul(smoothstep(0.05, 0.5, t)).mul(within(off))));
		const p = at(k).add(off).add(tuft.mul(gather)).add(rest.mul(pull)).add(up.mul(puff).mul(float(1).sub(exp(t.mul(-5)))).mul(float(1).sub(t.mul(0.35)))).toVar();
		const radius = form.z.mul(float(1).sub(wet.mul(0.55))).mul(rand.y.mul(0.6).add(0.7)).toVar();
		const s1 = normalize(cross(T1, up.add(vec3(1e-4, 2e-4, 0)))).toVar();
		const s2 = cross(T1, s1).toVar();
		const seed = rand.y.mul(6.2832).add(tuftOf.w.sub(0.5).mul(1.6)).add(select(loose, rand.x.mul(40), rand.x.sub(0.5).mul(0.7))).toVar();
		const turn = t.mul(form.w).mul(6.2832).add(seed).toVar();
		const grow = smoothstep(0, 0.18, t).mul(radius).toVar();
		p.addAssign(s1.mul(cos(turn).sub(cos(seed))).add(s2.mul(sin(turn).sub(sin(seed)))).mul(grow));
		T1.assign(normalize(T1.mul(reach).add(s2.mul(cos(turn)).sub(s1.mul(sin(turn))).mul(grow).mul(form.w).mul(6.2832))));
		const toEye = cameraPosition.sub(p).toVar();
		const far = max(length(toEye), 1e-3);
		const side = normalize(cross(T1, toEye).add(vec3(1e-7)));
		const px = form.x.mul(view.x).div(far).toVar();
		const keep = clamp(px.div(1.1), 0.06, 1).toVar();
		const stay = select(keep.greaterThanEqual(1), float(1), float(1).sub(smoothstep(keep.mul(0.75), keep, float(instanceIndex).div(view.z))));
		const ends = mix(rand.x.mul(0.35).add(0.3), 1, smoothstep(0.05, 0.6, blend.z)).mul(mix(mix(0.86, 0.68, wet), 1, mix(rand.z.mul(0.4).add(mix(rand.y, tuftOf.w, 0.5).mul(0.6)), rand.z.mul(0.15).add(mix(rand.y, tuftOf.w, 0.5).mul(0.85)), wet)));
		const width = form.x.div(sqrt(keep)).mul(max(1, float(1.1).div(max(px.div(sqrt(keep)), 1e-3)))).mul(stay).mul(select(bed, 3, mix(0.2, 1, blend.z).mul(0.6))).toVar();
		const taper = float(1).sub(smoothstep(ends.mul(mix(0.86, 0.7, wet)), ends, t).mul(0.9));
		width.mulAssign(max(taper, min(1, far.mul(0.9).div(max(width.mul(view.x), 1e-6)))).mul(select(t.greaterThan(ends.add(1e-3)), 0, 1)));
		const rim = min(1, length(M.mul(lock)).div(lockWide));
		const relief = smoothstep(0.02, 0.25, t);
		const edge = min(1, length(tuft).div(lockWide.mul(0.42)));
		tangent.assign(normalize(T1.sub(up.mul(dot(T1, up)).mul(float(1).sub(smoothstep(0.1, 0.5, t))).mul(float(1).sub(smoothstep(0.6, 0.9, dot(T1, up)))))));
		outward.assign(normalize(up.mul(1.15).sub(T1.mul(dot(up, T1)).mul(0.6)).sub(normalize(M.mul(lock).add(up.mul(1e-5))).mul(rim).add(normalize(tuft.add(up.mul(1e-5))).mul(edge)).mul(relief.mul(0.6).mul(mix(0.75, 1.1, wet)).mul(mix(0.35, 1, smoothstep(1, 4, reach.div(lockWide))))))));
		under.assign(mix(mix(0.75, rand.w.mul(0.36).add(0.34), blend.z), select(bed, 0.3, clamp(high.mul(0.85).add(t.mul(0.2)), 0, 1)), smoothstep(0.05, 0.45, t)).mul(mix(1, select(loose, 0.75, float(1.2).mul(float(1).sub(edge.mul(edge).mul(0.5))).mul(float(1).sub(rim.mul(rim).mul(0.35)))), relief)));
		return p.add(side.mul(across).mul(width));
	})();

	const own = wet.mul(b.z);
	const kind = varying(rand, 'vHairR');
	const along = varying(t, 'vHairA');
	const colorNode = Fn(() => {
		const r = kind.x.mul(2).sub(1);
		const shade = materialColor.rgb.mul(r.mul(0.5).add(kind.y.mul(2).sub(1).mul(0.6).mul(smoothstep(0.03, 0.4, along)).mul(float(1).sub(own.mul(0.25)))).mul(b.x).add(1)).mul(mix(0.62, 1, smoothstep(0, 0.5, along)).mul(mix(0.95, 1.45, along))).mul(mix(mix(0.6, 0.45, own), 1.7, under)).toVar();
		return pow(max(shade, vec3(1e-4)), vec3(own.mul(0.15).add(1))).mul(float(1).sub(own.mul(0.45)));
	})();
	const normalNode = Fn(() => {
		const T2 = normalize(tangent);
		// the strand's own cross-way normal, leaning toward where the head faces
		const n = normalize(outward).toVar();
		n.assign(normalize(n.sub(T2.mul(dot(n, T2)))));
		return normalize(cameraViewMatrix.mul(T.vec4(n, 0)).xyz);
	})();
	const roughnessNode = clamp(sqrt(a.y.mul(float(1).sub(own.mul(0.45)))).add(0.05), 0.2, 1);
	return { positionNode, normalNode, colorNode, roughnessNode };
}
