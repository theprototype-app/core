// LONG HAIR IN THE CINEMATIC VIEW (lazy: the view's chunk): hair/hairShader.js strandVertex as TSL nodes on the strands' own
// material, which the standard view never reads. Same guides, same strands, same places. The light is this view's own
// lobe on a normal that faces the eye along the strand, so the shine runs across the hair as it does there; the coloured
// second highlight has no lobe of its own here: the one highlight takes the hair's colour instead (a little metalness, by
// `soft`), and no light comes through the strands: their colour is lifted. `scalpColor` is the head under them.

/** @param {{ W: any, T: any }} o three/webgpu, three/tsl @param {Record<string, { value: any }>} u hairStrands.js uniforms
 * @returns {{ positionNode: any, normalNode: any, colorNode: any, roughnessNode: any, metalnessNode: any }} */
export function strandNodes({ T }, u) {
	const {
		Fn, uniform, attribute, textureLoad, varying, select, int, ivec2, float, vec2, vec3, mat3, mix, clamp, pow, exp, sin, cos, sqrt, abs, dot, max, min,
		smoothstep, fract, cross, length, normalize, positionGeometry, cameraPosition, cameraViewMatrix, instanceIndex, materialColor
	} = T;
	const [form, view, a, b] = [u.hsForm, u.hsView, u.hrA, u.hrB].map((x) => uniform(x.value));
	const wet = uniform(0).onRenderUpdate(() => u.hsWet.value);
	const [root, out, lock, guide, blend, rand] = [['aRoot', 'vec3'], ['aOut', 'vec3'], ['aLock', 'vec3'], ['aGuide', 'vec3'], ['aBlend', 'vec3'], ['aRand', 'vec4']].map(([n, t]) => attribute(n, t));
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
	const fade = varying(float(0), 'vHairF');
	const skin = uniform(u.hsSkin.value);
	/** the short fine hairs of a hairline and a parting (hairShader.js `fine`) */
	const fine = blend.z.lessThan(-0.5);
	const edge = select(fine, 0, blend.z);

	const loose = rand.x.greaterThan(0.94);
	const bed = rand.w.lessThan(0.3).and(edge.greaterThan(0.85));
	const positionNode = Fn(() => {
		const share = select(fine, vec2(0), blend.xy.mul(vec2(together(row(guide.y)), together(row(guide.z))))).toVar();
		const at = (/** @type {any} */ i) => cell(i, row(guide.x)).mul(float(1).sub(share.x).sub(share.y)).add(cell(i, row(guide.y)).mul(share.x)).add(cell(i, row(guide.z)).mul(share.y));
		const M = mat3(cell(last.add(1), row(guide.x)), cell(last.add(2), row(guide.x)), cell(last.add(3), row(guide.x)));
		const start = at(int(0)).toVar();
		const off = cell(int(0), row(guide.x)).add(M.mul(root)).sub(start).toVar();
		const up = normalize(M.mul(out)).toVar();
		const reach = length(at(int(1)).sub(start)).mul(view.y).toVar();
		const soak = wet.mul(float(1).sub(smoothstep(0.85, 0.95, view.w)));
		const own = fract(guide.x.mul(0.618).add(0.31));
		const point = soak.mul(mix(0.5, 1, own)).toVar();
		share.mulAssign(float(1).sub(point.mul(smoothstep(0.15, 0.85, t))));
		const T1 = normalize(at(min(k.add(1), last)).sub(at(max(k.sub(1), int(0)))).add(up.mul(1e-6))).toVar();
		const pull = mix(view.w.mul(smoothstep(0, 0.7, t)).mul(select(loose, 0.15, 1)), smoothstep(0, 0.3, t).mul(t.mul(0.45).add(0.55)), soak).mul(mix(1, min(1, reach.mul(0.3).div(max(length(M.mul(lock)), 1e-5))), soak)).toVar();
		const high = select(bed, 0.05, select(loose, 1.15, rand.y.mul(0.6).add(rand.w.mul(0.3)).add(0.12))).toVar();
		const puff = form.y.mul(float(1).sub(wet.mul(0.93))).mul(select(bed.or(loose), high, high.mul(0.35).add(0.4)));
		/** short soaked hair cannot reach the middle of its lock @param {any} v */
		const within = (v) => min(1, reach.mul(0.3).div(max(length(v), 1e-5)));
		off.mulAssign(float(1).sub(soak.mul(0.3).mul(smoothstep(0.05, 0.4, t)).add(point.mul(0.68).mul(t).mul(t)).mul(within(off))));
		pull.mulAssign(float(1).sub(smoothstep(0.7, 1, t).mul(0.45).mul(float(1).sub(wet)).mul(float(1).sub(smoothstep(0.85, 0.95, view.w))))); // dry, a lock opens again at its end
		const p = at(k).add(off).add(M.mul(lock).mul(pull)).add(up.mul(puff).mul(float(1).sub(exp(t.mul(-5)))).mul(float(1).sub(t.mul(0.35)))).toVar();
		// neighbouring guides run into one lock (hairShader.js, `lead`)
		const lead = textureLoad(u.hsTex.value, ivec2(last.add(1), row(guide.x))).w.toVar();
		const swing = fract(lead.mul(0.618).add(0.31));
		const join = soak.mul(together(row(lead))).mul(smoothstep(0.35, 1, t)).mul(0.85).mul(edge).toVar();
		const over = cell(k, row(lead)).sub(cell(k, row(guide.x))).toVar();
		join.mulAssign(within(over));
		p.addAssign(over.mul(join).add(up.mul(length(over)).mul(0.3).mul(join)));
		p.addAssign(normalize(cross(T1, up).add(vec3(1e-6))).mul(reach).mul(soak).mul(swing.sub(0.5).mul(0.11).mul(t).mul(t).add(sin(swing.mul(40).add(t.mul(7))).mul(0.02).mul(t))));
		const radius = select(fine, 0, form.z.mul(float(1).sub(wet.mul(0.55))).mul(rand.y.mul(0.6).add(0.7))).toVar();
		const way = M.mul(lock).toVar();
		way.subAssign(up.mul(dot(way, up)).mul(0.8).mul(wet));
		const bend = normalize(cell(min(int(2), last), row(guide.x)).sub(cell(int(0), row(guide.x))).add(up.mul(1e-6))).mul(0.6).sub(up.mul(0.3)).mul(length(way)).toVar();
		p.assign(select(fine, cell(int(0), row(guide.x)).add(M.mul(root)).add(way.mul(t)).add(bend.mul(t).mul(t)), p));
		T1.assign(select(fine, normalize(way.add(bend.mul(t).mul(2)).add(up.mul(1e-6))), T1));
		const s1 = normalize(cross(T1, up.add(vec3(1e-4, 2e-4, 0)))).toVar();
		const s2 = cross(T1, s1).toVar();
		const seed = rand.y.mul(6.2832).add(select(loose, rand.x.mul(40), rand.x.sub(0.5).mul(0.7))).toVar();
		const turn = t.mul(form.w).mul(6.2832).add(seed).toVar();
		const grow = smoothstep(0, 0.18, t).mul(radius).toVar();
		p.addAssign(s1.mul(cos(turn).sub(cos(seed))).add(s2.mul(sin(turn).sub(sin(seed)))).mul(grow));
		T1.assign(normalize(T1.mul(reach).add(s2.mul(cos(turn)).sub(s1.mul(sin(turn))).mul(grow).mul(form.w).mul(6.2832))));
		const toEye = cameraPosition.sub(p).toVar();
		const far = select(view.x.lessThan(0), 1, max(length(toEye), 1e-3)).toVar(), scale = abs(view.x); // under 0: its shadow, the same at every distance
		const side = normalize(cross(T1, toEye).add(vec3(1e-7)));
		const px = form.x.mul(scale).div(far).toVar();
		const keep = clamp(px.div(1.1), 0.06, 1).toVar();
		const stay = select(keep.greaterThanEqual(1), float(1), float(1).sub(smoothstep(keep.mul(0.75), keep, float(instanceIndex).div(view.z))));
		const ends = select(fine, 1, mix(mix(0.86, 0.68, wet), 1, mix(rand.z.mul(0.75).add(rand.y.mul(0.25)), rand.z.mul(0.2).add(rand.y.mul(0.8)), wet)));
		// never under a pixel wide; what it lacks in width it gives up in colour where skin is under it
		const pixel = far.div(scale);
		const width = select(fine, form.x.mul(0.5), form.x.div(sqrt(keep)).mul(max(1, float(1.1).div(max(px.div(sqrt(keep)), 1e-3)))).mul(select(bed, 3, mix(0.2, 1, edge).mul(0.6)))).toVar();
		const thin = clamp(width.div(pixel), 0, 1);
		fade.assign(select(fine, clamp(float(1).sub(thin.mul(float(1).sub(t.mul(0.6)))), t.mul(0.6).add(0.25), 0.95).mul(float(1).sub(smoothstep(0, 0.03, blend.x.add(blend.y.mul(t))))).mul(float(0.75).sub(wet.mul(0.6))), float(1).sub(edge).mul(float(1).sub(smoothstep(0.02, 0.12, t))).mul(max(0.55, float(1).sub(thin))).mul(float(1).sub(wet.mul(0.4)))));
		width.assign(max(width, pixel.mul(0.8)).mul(stay));
		const taper = float(1).sub(smoothstep(ends.mul(mix(0.86, 0.7, wet)), ends, t).mul(0.9));
		width.mulAssign(max(taper, min(1, far.mul(0.9).div(max(width.mul(scale), 1e-6)))).mul(select(t.greaterThan(ends.add(1e-3)), 0, 1)));
		tangent.assign(normalize(T1.sub(up.mul(dot(T1, up)).mul(float(1).sub(smoothstep(0.1, 0.5, t))).mul(float(1).sub(smoothstep(0.6, 0.9, dot(T1, up)))))));
		outward.assign(normalize(up.mul(1.15).sub(T1.mul(dot(up, T1)).mul(0.6)).sub(normalize(M.mul(lock).add(up.mul(1e-5))).mul(select(fine, 0, wet.mul(0.7).mul(smoothstep(0.1, 0.5, t)).mul(within(M.mul(lock))))))));
		under.assign(select(fine, float(0.75).sub(wet.mul(0.45)), mix(mix(0.75, rand.w.mul(0.36).add(0.34), edge), select(bed, 0.3, clamp(high.mul(0.85).add(t.mul(0.2)), 0, 1)), smoothstep(0.05, 0.45, t))));
		return p.add(side.mul(across).mul(width));
	})();

	const own = wet.mul(b.z);
	// the highlight in the hair's own colour (hairShader.js TRT): none on a hair that is mostly the skin under it
	const tinted = b.y.mul(0.2).mul(float(1).sub(fade)).mul(float(1).sub(fade));
	const kind = varying(rand, 'vHairR');
	const along = varying(t, 'vHairA');
	const colorNode = Fn(() => {
		const r = kind.x.mul(2).sub(1);
		const shade = materialColor.rgb.mul(r.mul(0.5).add(kind.y.mul(2).sub(1).mul(0.6).mul(smoothstep(0.03, 0.4, along)).mul(float(1).sub(own.mul(0.6)))).mul(b.x).add(1)).mul(mix(0.6, 1, smoothstep(0, 0.6, along)).mul(mix(0.92, 1.3, along))).mul(mix(mix(0.6, 0.45, own), 1.7, under)).toVar();
		// the metal part takes its share of the colour away: give it back, or a soft head is a darker head
		return mix(pow(max(shade, vec3(1e-4)), vec3(own.mul(0.15).add(1))).mul(float(1).sub(own.mul(0.52))).div(float(1).sub(tinted)), skin.mul(float(1).sub(own.mul(0.4))), fade);
	})();
	const normalNode = Fn(() => {
		const T2 = normalize(tangent);
		// the strand's own cross-way normal, leaning toward where the head faces
		const n = normalize(outward).toVar();
		n.assign(normalize(n.sub(T2.mul(dot(n, T2)))));
		return normalize(cameraViewMatrix.mul(T.vec4(n, 0)).xyz);
	})();
	const roughnessNode = clamp(sqrt(a.y.mul(float(1).sub(own.mul(0.45)))).add(0.05), 0.2, 1);
	return { positionNode, normalNode, colorNode, roughnessNode, metalnessNode: tinted };
}

/** The head under long hair (hairShader.js `hrRoom` and BODY): the scalp is in the hair's colour and in its shade, and at the
 * hairline and the parting the skin comes through. Without strands the material keeps its own colour.
 * @param {any} T three/tsl @param {Record<string, any>} u the hair look's uniforms, as nodes @returns {any} colorNode */
export function scalpColor(T, u) {
	const { Fn, varying, select, float, vec3, mix, clamp, sin, abs, min, max, floor, fract, atan, dot, cross, smoothstep, positionGeometry, materialColor } = T;
	const p = positionGeometry.sub(u.hrMid);
	const at = varying(vec3(dot(p, u.hrSide), dot(p, u.hrDown).negate(), dot(p, cross(u.hrDown, u.hrSide))), 'vHairAt');
	return Fn(() => {
		const [cap, span] = [u.hrCap, u.hrSpan];
		const front = clamp(at.z.div(cap.z).mul(1.4), 0, 1);
		const round = atan(at.x, at.z);
		const edge = sin(round.mul(9)).mul(0.015).add(sin(round.mul(23).add(1)).mul(0.008)).sub(fract(sin(floor(round.mul(260)).mul(12.9898)).mul(43758.5453)).mul(0.006));
		const room = cap.x.mul(float(1).sub(front.mul(0.6).mul(cap.y))).add(edge).sub(span.x.sub(at.y).div(span.y)).toVar();
		const parted = abs(at.x.div(span.y).add(sin(at.z.div(span.y).mul(31)).mul(0.004))).mul(11).add(1.1).sub(clamp(at.z.div(cap.z).mul(1.5).add(0.75), 0, 1));
		room.assign(select(cap.w.greaterThan(1.5), min(room, parted), room));
		const hair = select(u.hrOwn.w.greaterThan(0.5), u.hrOwn.xyz, materialColor.rgb);
		// 0.33: a scalp lies in the shade of its hair, and this view has no shade of its own for it
		const shade = smoothstep(-0.05, 0.11, room).pow(2);
		const under = mix(mix(materialColor.rgb, hair.mul(0.45), shade.mul(0.92)).mul(float(1).sub(shade.mul(0.5))), hair.mul(0.33), smoothstep(0.1, 0.12, room));
		return select(cap.w.greaterThan(0.5).and(u.hrBare.lessThan(0.5)), max(under, vec3(0)), materialColor.rgb);
	})();
}
