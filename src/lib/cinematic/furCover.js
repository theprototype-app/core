// FUR AND GRASS IN THE CINEMATIC VIEW (lazy: the view's chunk): fur/furShader.js as TSL nodes on the coat's own materials, which
// the standard view never reads. Same roots, same bend, same rings of grass, so the coat stands where it stands there. The
// light is this view's own lobe on a normal that faces the eye along the hair (as hairCover.js); the undercoat's dots are cut,
// not blended, and a still pattern on the screen stands in for what is finer than a pixel.

/** @param {{ T: any }} o three/tsl @param {Record<string, { value: any }>} u furRuntime.js uniforms @param {boolean} shells @param {boolean} skinned @param {boolean} field @param {boolean} [face] it follows shape keys @param {boolean} [thin] the least level's hairs
 * @returns {{ positionNode: any, normalNode: any, colorNode: any, roughnessNode: any, maskNode?: any }} */
export function furNodes({ T }, u, shells, skinned, field, face = false, thin = false) {
	const {
		Fn, uniform, attribute, textureLoad, varying, select, int, ivec2, ivec3, uvec3, float, vec2, vec3, vec4, mat3, mat4, mix, clamp, pow, exp2, sin, cos, sqrt, dot, max, min, abs, floor,
		smoothstep, fract, cross, length, normalize, positionGeometry, cameraPosition, cameraViewMatrix, instanceIndex, vertexIndex, materialColor, dFdx, dFdy
	} = T;
	/** its value now, whatever object it is by then @param {string} k */
	const live = (k) => uniform(u[k].value).onRenderUpdate(() => u[k].value);
	const [form, view, a, b, long, push, time, tipColour] = ['hsForm', 'hsView', 'hrA', 'hrB', 'fuForm', 'fuPush', 'fuTime', 'fuTip'].map(live);
	const [wet, fall, matrix, tuftSpan, boneBy] = ['hsWet', 'fuFall', 'fuMat', 'fuSpan', 'fuBy'].map(live);

	const place = () => {
		if (!skinned) return matrix;
		const [bind, unbind] = ['fuBind', 'fuUnbind'].map(live);
		const [index, weight] = ['fuIndex', 'fuWeight'].map((n) => attribute(n, 'vec4'));
		const wide = int(u.fuBones.value.image.width);
		const texel = (/** @type {any} */ i) => textureLoad(u.fuBones.value, ivec2(i.mod(wide), i.div(wide)));
		const bone = (/** @type {string} */ k) => {
			const i = int(index[k].mul(shells ? 1 : boneBy).add(0.5)).mul(4).toVar();
			return mat4(texel(i), texel(i.add(1)), texel(i.add(2)), texel(i.add(3))).mul(weight[k]);
		};
		return matrix.mul(unbind).mul(bone('x').add(bone('y')).add(bone('z')).add(bone('w'))).mul(bind);
	};
	/** where a root stands with the shapes that are on (furMoved.js) @param {any} at @param {() => any} corner */
	const stand = (at, corner) => {
		if (!face) return at;
		const i = int(corner()).toVar(), wide = int(u.fuMoved.value.image.width);
		return at.add(textureLoad(u.fuMoved.value, ivec2(i.mod(wide), i.div(wide))).xyz);
	};
	const sway = (/** @type {any} */ at, /** @type {any} */ up, /** @type {any} */ own) => {
		const force = length(push.xyz);
		const phase = dot(at, push.xyz.div(max(force, 1e-4))).mul(5).div(time.y).sub(time.x.mul(min(force, 3).add(1.5)));
		const gust = sin(phase).mul(0.3).add(sin(phase.mul(2.3).add(at.y.mul(4).div(time.y))).mul(0.2)).add(sin(time.x.mul(7).add(own.mul(40))).mul(0.12)).add(0.7);
		const p = push.xyz.mul(gust).mul(push.w).toVar();
		p.subAssign(up.mul(min(0, dot(p, up))).mul(0.8));
		return p.div(length(p).mul(0.6).add(1));
	};

	const tangent = varying(vec3(0, 1, 0), 'vFurT');
	const outward = varying(vec3(0, 1, 0), 'vFurN');
	const along = varying(float(0), 'vFurA');
	const kind = varying(vec4(0.5), 'vFurR');
	const plain = varying(float(0), 'vFurPlain'); // far grass, on its way into the ground's colour
	const card = varying(vec2(0), 'vFurC'); // across a blade, its width in pixels
	const skin = varying(vec4(0), 'vFurP');
	const lays = varying(vec3(0), 'vFurL');
	const hangs = varying(float(0), 'vFurH'); // long hair: a mane, a horse's tail

	/** one blade of a ring @returns {{ root: any, out: any, lay: any, tuft: any, rand: any, wide: any, here: any }} */
	const blade = () => {
		const [area, eye, base] = ['fuArea', 'fuEye', 'fuBase'].map(live);
		const luck = (/** @type {any} */ i, /** @type {any} */ j, /** @type {any} */ k) => {
			// WGSL shifts a vector by a vector only: a plain number there is no shader, and the whole view goes off
			const v = uvec3(ivec3(i, j, k)).mul(1664525).add(1013904223).toVar();
			const turn = () => (v.x.addAssign(v.y.mul(v.z)), v.y.addAssign(v.z.mul(v.x)), v.z.addAssign(v.x.mul(v.y)));
			turn();
			v.assign(v.bitXor(v.shiftRight(uvec3(16))));
			turn();
			return vec3(v.shiftRight(uvec3(8))).div(16777216);
		};
		const across = int(eye.w.add(0.5));
		const all = across.mul(across);
		const ring = int(instanceIndex).div(all).toVar();
		const k = int(instanceIndex).sub(ring.mul(all)).toVar();
		const wide = exp2(float(ring)).toVar();
		const gap = eye.z.mul(wide).toVar();
		const id = ivec2(floor(eye.xy.div(gap.mul(2)))).mul(2).add(ivec2(k.mod(across), k.div(across))).sub(across.div(2)).toVar();
		const one = luck(id.x, id.y, ring).toVar();
		const more = luck(id.x, id.y, ring.add(77)).toVar();
		const at = vec2(id).add(one.xy).mul(gap).toVar();
		const off = abs(at.sub(eye.xy));
		const d = max(off.x, off.y).div(float(across).mul(0.5).mul(gap)).toVar();
		const here = float(1).sub(smoothstep(0.8, 1, d)).mul(select(ring.equal(0), float(1), smoothstep(0.18, 0.4, d))).toVar();
		const gone = fract(more.y.mul(7.3).add(more.z.mul(3.7))).mul(0.85).toVar();
		here.assign(smoothstep(gone, gone.add(0.15), here));
		const { width, height } = u.fuMap.value.image;
		const size = vec2(width, height);
		const m = at.sub(area.xy).mul(area.zw).toVar();
		const s = clamp(m.mul(size).sub(0.5), vec2(0), size.sub(1.001)).toVar();
		const c = ivec2(s).toVar();
		const f = fract(s);
		const [q0, q1, q2, q3] = [[0, 0], [1, 0], [0, 1], [1, 1]].map(([x, y]) => textureLoad(u.fuMap.value, c.add(ivec2(x, y))).toVar());
		const ground = mix(mix(q0, q1, f.x), mix(q2, q3, f.x), f.y).toVar();
		const bare = min(min(q0.w, q1.w), min(q2.w, q3.w)).lessThanEqual(0).or(min(m.x, m.y).lessThan(0)).or(max(m.x, m.y).greaterThan(1));
		here.assign(select(bare, float(0), here));
		const B = mat3(base);
		const out = B.mul(normalize(vec3(ground.y.negate(), 1, ground.z.negate()))).toVar();
		const tuft = eye.z.mul(5);
		const mid = floor(at.div(tuft)).toVar();
		const to = mid.add(0.2).add(luck(int(mid.x), int(mid.y), int(991)).xy.mul(0.6)).mul(tuft).sub(at);
		const [x, y] = [at.x.div(eye.z), at.y.div(eye.z)];
		const patches = sin(x.mul(0.021).add(sin(y.mul(0.013)).mul(2))).mul(0.25).add(sin(y.mul(0.034).add(x.mul(0.011))).mul(0.25)).add(0.5);
		return {
			root: vec4(B.mul(vec3(at.x, ground.x, at.y)), ground.w).toVar(),
			out,
			lay: normalize(cross(out, B.mul(vec3(0, 0, 1))).add(vec3(1e-6))),
			tuft: B.mul(vec3(to.x, 0, to.y)),
			rand: vec4(one.z, mix(more.x, patches, 0.7), more.y, more.z).toVar(),
			wide: pow(max(1, d.mul(wide).div(0.45)), 0.88).toVar(),
			here
		};
	};

	const hair = Fn(() => {
		const r = field ? blade() : { root: attribute('aRoot', 'vec4'), out: attribute('aOut', 'vec3'), lay: attribute('aLay', 'vec3'), tuft: attribute('aTuft', 'vec3'), rand: attribute('aRand', 'vec4'), wide: float(1), here: float(1) };
		const { rand } = r;
		const M = place().toVar();
		const R = (/** @type {any} */ v) => M.mul(vec4(v, 0)).xyz;
		const t = positionGeometry.y.div(view.y);
		const grass = time.z;
		const root = M.mul(vec4(stand(r.root.xyz, () => attribute('aCorner', 'float').add(0.5)), 1)).xyz.toVar();
		const up = normalize(R(r.out)).toVar();
		up.assign(normalize(mix(up, fall.negate(), grass.mul(0.6))));
		const lay = normalize(R(r.lay)).toVar();
		const len = long.x.mul(r.root.w).mul(mix(0.72, 1.08, rand.z)).mul(mix(1, rand.w.mul(0.65).add(0.55), grass)).mul(T.log2(r.wide).mul(0.1).add(1)).toVar();
		const turn = rand.x.sub(0.5).mul(0.9).add(rand.y.sub(0.5).mul(1.5)).mul(long.z).mul(mix(1, 4, grass)).mul(float(1).sub(smoothstep(1.02, 1.6, r.root.w).mul(0.6)));
		lay.assign(lay.mul(cos(turn)).add(cross(up, lay).mul(sin(turn))));
		const lie = clamp(long.y.mul(mix(1, rand.z.mul(1.6).add(0.5), grass)).add(rand.w.sub(0.5).mul(0.5).mul(long.z)).add(wet.mul(0.3)), 0, 1).toVar();
		lie.assign(mix(1, lie, mix(smoothstep(0.02, 0.5, r.root.w), 1, grass)));
		lie.assign(mix(lie, 0.93, smoothstep(0.55, 0.85, r.root.w).mul(float(1).sub(grass)).mul(0.8))); // long hair lies along the body
		const hang = smoothstep(1.02, 1.6, r.root.w).mul(float(1).sub(grass)).toVar(); // a mane, a horse's tail (furShader.js)
		const low = normalize(mix(up.mul(mix(1, 0.45, lie)).add(lay.mul(lie).mul(0.7)), up.mul(0.35).add(lay.mul(0.9)).add(fall.mul(0.15)), hang));
		const high = normalize(up.mul(mix(1, 0.16, lie)).add(lay.mul(lie)).add(fall.mul(mix(wet.mul(0.3).add(float(1).sub(form.z).mul(0.5)).add(0.12), lie.mul(rand.x).mul(0.75).add(wet.mul(0.2)), grass))).add(sway(root, up, rand.x))).toVar();
		high.assign(normalize(high.add(up.mul(max(0, rand.w.mul(0.1).add(0.08).sub(dot(high, up)))).mul(float(1).sub(hang))).add(fall.mul(3).add(lay.mul(1.6)).mul(hang))));
		const tuft = R(r.tuft).mul(tuftSpan).toVar();
		const pull = mix(long.w.mul(mix(0.35, 1.1, rand.w)), 1, wet.mul(float(1).sub(grass.mul(0.5)))).toVar();
		const mid = low.mul(len).mul(0.45).add(tuft.mul(pull).mul(0.2)).toVar();
		const tip = mid.add(high.mul(len).mul(0.6)).add(tuft.mul(pull).mul(0.7)).toVar();
		const p = root.add(mid.mul(t.mul(2).mul(float(1).sub(t)))).add(tip.mul(t.mul(t))).toVar();
		const T1 = normalize(mid.mul(float(1).sub(t)).add(tip.sub(mid).mul(t)).add(up.mul(1e-6))).toVar();
		const toEye = cameraPosition.sub(p).toVar();
		const far = max(length(toEye), 1e-3).toVar();
		const side = normalize(cross(T1, toEye).add(vec3(1e-7))).toVar();
		const flat = normalize(cross(T1, vec3(cos(rand.x.mul(44)), 0.1, sin(rand.x.mul(44))))).toVar();
		side.assign(select(grass.greaterThan(0.5), normalize(mix(select(dot(flat, side).lessThan(0), flat.negate(), flat), side, 0.4)), side));
		const full = form.x.mul(r.wide).toVar();
		full.assign(select(grass.greaterThan(0.5), min(full, len.mul(T.log2(r.wide).mul(0.05).add(0.12))), full.mul(mix(0.2, 1, smoothstep(0.04, 0.5, r.root.w))).mul(mix(0.55, 1.25, rand.z))));
		const rootEye = cameraPosition.sub(root).toVar();
		const rootFar = max(length(rootEye), 1e-3).toVar();
		const px = full.mul(view.x).div(rootFar).toVar();
		const keep = (field ? float(1) : clamp(px.div(form.w), 0.05, 1)).toVar();
		const stay = select(keep.greaterThanEqual(1), float(1), float(1).sub(smoothstep(keep.mul(0.75), keep, float(instanceIndex).div(view.z)))).mul(r.here).toVar();
		stay.assign(select(dot(up, rootEye).lessThan(rootFar.mul(-0.55)).and(grass.lessThan(0.5)).and(hang.lessThan(0.5)), float(0), stay));
		const width = full.div(sqrt(keep)).mul(max(1, form.w.div(max(px.div(sqrt(keep)), 1e-3)))).mul(stay).mul(mix(0.7, 1.2, rand.w)).toVar();
		// thin: the least level's few broad hairs (furShader.js FUR_THIN)
		const taper = thin ? select(t.lessThan(0.18), mix(0.1, 1.1, t.div(0.18)), max(0.06, pow(max(0, float(1).sub(t.sub(0.18).div(0.82))), 1.45).mul(1.1))) : float(1).sub(select(grass.greaterThan(0.5), pow(t, 2.6), smoothstep(0.1, 1, t)).mul(0.92));
		width.mulAssign(max(taper, min(1, far.mul(mix(form.w.mul(0.64), 1.05, view.w.mul(float(1).sub(grass)))).div(max(width.mul(view.x), 1e-6)))));
		tangent.assign(T1);
		outward.assign(normalize(up.add(lay.mul(hang).mul(1.2)).add(T1.mul(float(1).sub(grass).mul(0.25))).sub(normalize(tuft.add(up.mul(1e-5))).mul(t).mul(wet.mul(0.9).add(0.35)))));
		if (thin) outward.assign(normalize(mix(outward, up, float(1).sub(grass).mul(float(1).sub(hang)).mul(max(0.6, float(1).sub(t.div(0.58))))))); // lit as the skin under it
		plain.assign(clamp(T.log2(r.wide).div(4), 0, 1).mul(0.88));
		card.assign(vec2(positionGeometry.x.mul(2), px.div(sqrt(keep))));
		const share = field ? float(1) : mix(sqrt(keep), 1, grass).toVar(); // a hair that stands for many differs less (furShader.js)
		const held = mix(share, 1, live('fuSpread').mul(mix(0.2, 1, smoothstep(0.22, 0.36, share)))).toVar(); // a black coat with white tips (furShader.js)
		along.assign(mix(mix(0.57, t, held), 0.66, plain));
		hangs.assign(hang);
		kind.assign(mix(mix(vec4(0.5, rand.y, 0.5, rand.w), rand, share), vec4(0.5), plain));
		outward.assign(normalize(mix(outward, up, plain)));
		if (thin) p.addAssign(normalize(toEye).mul(full).mul(0.35)); // off the skin, toward the eye (furShader.js)
		// one that is not here lies in a point under the skin
		return select(stay.lessThanEqual(0), root.sub(up.mul(len)), p.add(side.mul(positionGeometry.x).mul(width)));
	});

	const layer = Fn(() => {
		const lay4 = attribute('aLay', 'vec4');
		const M = place().toVar();
		const R = (/** @type {any} */ v) => M.mul(vec4(v, 0)).xyz;
		const high = live('fuHigh');
		const h = high.x.add(high.y.mul(float(instanceIndex))).toVar();
		const root = M.mul(vec4(stand(positionGeometry, () => vertexIndex), 1)).xyz.toVar();
		const up = normalize(R(attribute('aOut', 'vec3'))).toVar();
		const lay = normalize(R(lay4.xyz).add(up.mul(1e-5))).toVar();
		const len = long.x.mul(form.z).mul(lay4.w).mul(float(1).sub(smoothstep(0.2, 0.6, lay4.w).mul(0.42)));
		const lie = mix(1, long.y, smoothstep(0.02, 0.5, lay4.w)).toVar();
		const way = up.mul(mix(0.9, 0.34, lie)).mul(h).add(lay.mul(lie).mul(0.75).add(sway(root, up, float(0.5)).mul(0.4)).add(fall.mul(0.15)).mul(h.mul(h)));
		tangent.assign(normalize(up.mul(mix(0.9, 0.34, lie)).add(lay.mul(lie).mul(1.5).mul(h))));
		outward.assign(up);
		along.assign(h);
		skin.assign(vec4(positionGeometry, lay4.w));
		lays.assign(lay4.xyz);
		return root.add(way.mul(len));
	});

	const hash = (/** @type {any} */ id) => {
		const q = fract(id.mul(vec3(0.1031, 0.103, 0.0973))).toVar();
		q.addAssign(dot(q, q.yxz.add(33.33)));
		return fract(q.x.add(q.y).mul(q.z));
	};
	const noise = (/** @type {any} */ p) => {
		const i = floor(p).toVar();
		const f = fract(p).toVar();
		f.assign(f.mul(f).mul(vec3(3).sub(f.mul(2))));
		const row = (/** @type {number} */ y, /** @type {number} */ z) => mix(hash(i.add(vec3(0, y, z))), hash(i.add(vec3(1, y, z))), f.x);
		return mix(mix(row(0, 0), row(1, 0), f.y), mix(row(0, 1), row(1, 1), f.y), f.z);
	};

	/** the dot of the undercoat at this pixel: x = 0 no hair, else how light it is there, yzw = its luck */
	const dot4 = Fn(() => {
		const cell = live('fuCell');
		const broad = skin.xyz.mul(cell).toVar();
		const size = max(length(dFdx(broad)), length(dFdy(broad))).toVar();
		// a short coat (a face) is a fine one, every coat finer near the eye and on stretched skin (furShader.js SHELL_DOT)
		const patch = noise(broad.mul(0.35)).toVar();
		const finer = select(skin.w.lessThan(patch.mul(0.09).add(0.13)), float(1.5), float(1)).mul(exp2(clamp(floor(T.log2(float(0.14).div(max(size, 1e-4))).add(patch)), 0, 2))).toVar();
		const at = broad.mul(finer).toVar();
		size.mulAssign(finer);
		// a step away: coarser cells, their hairs longer and narrower, and as light as the coat is at this distance (furShader.js SHELL_DOT)
		const HAIRY = 0.66;
		const slim = smoothstep(0.2, 0.35, size).toVar();
		const press = mix(0.72, 0.88, slim).toVar();
		const even = mix(HAIRY, 1, smoothstep(0.3, 0.8, size)).toVar();
		const coarser = select(size.greaterThan(0.2), exp2(clamp(floor(T.log2(float(0.4).div(max(size, 1e-4))).add(patch)), -1, 0)), float(1)).toVar();
		at.mulAssign(coarser);
		size.mulAssign(coarser);
		const lay = normalize(lays.add(vec3(1e-6))).toVar();
		const near = (/** @type {any} */ c) => {
			const id = floor(c).toVar();
			const q = fract(id.mul(vec3(0.1031, 0.103, 0.0973))).toVar();
			q.addAssign(dot(q, q.yxz.add(33.33)));
			const luck = fract(q.xxy.add(q.yxx).mul(q.zyx)).toVar();
			const d = at.sub(id).sub(0.5).sub(luck.sub(0.5).mul(0.7)).toVar();
			return vec4(length(d.sub(lay.mul(dot(d, lay)).mul(press))), luck);
		};
		const best = near(at).toVar();
		for (const s of [-0.9, 0.9, -1.8, 1.8]) {
			const n = near(at.add(lay.mul(s))).toVar();
			best.assign(select(n.x.lessThan(best.x), n, best));
		}
		const h = along;
		const lump = sin(broad.x.mul(0.31).add(sin(broad.y.mul(0.23)).mul(2))).add(sin(broad.y.mul(0.29).add(broad.z.mul(0.33)).add(sin(broad.z.mul(0.19).add(broad.x.mul(0.11))).mul(2)))).mul(0.25).add(0.5).toVar();
		const tall = mix(0.55, 1, best.y).mul(mix(0.75, 1, lump));
		const r = mix(0.62, 0.12, h.div(tall)).mul(mix(1, 0.6, slim));
		const on = select(h.lessThan(tall).and(best.x.lessThan(r)), float(1), float(0));
		const mean = float(1).sub(smoothstep(0.55, 1, h)).mul(mix(0.95, 0.12, h));
		const far = smoothstep(0.45, 1, size);
		const fine = noise(at.mul(0.45)).add(noise(at.add(lay.mul(3)).mul(0.45))).add(noise(at.sub(lay.mul(3)).mul(0.45))).div(3);
		const streak = mix(clamp(fine.sub(0.5).mul(1.6).add(0.5), 0, 1), 0.5, smoothstep(0.4, 1.2, size.mul(0.45))).toVar();
		const light = mix(1, streak.mul(0.42).add(0.78), far).mul(mix(0.76, 1.02, lump)).mul(even.div(mix(HAIRY, 1, far)));
		const high = live('fuHigh'); // the lowest layer drawn has no holes, or the bare skin glints through them
		return vec4(select(mix(on, mean, far).greaterThan(0.5).or(h.lessThan(high.x.add(high.y.mul(0.5)))), light, float(0)), mix(best.yzw, vec3(streak), far));
	});

	const own = wet.mul(b.z);
	/** thin: how much a hair is still the skin it starts from (furShader.js fuBorn) */
	const born = () => float(1).sub(smoothstep(0.12, 0.45, along));
	/** where on its hair a dot of the undercoat is, for the tip's colour: its end is a quarter of a cell wide, and
	 * smaller than a pixel it is no pale point. Only downward: one deep in the coat has no pale tip, or a black coat turns grey */
	const dotAlong = () => {
		const at = skin.xyz.mul(live('fuCell'));
		return min(along, mix(0.57, along, clamp(float(0.24).div(max(max(length(dFdx(at)), length(dFdy(at))), 1e-4)), 0, 1)));
	};
	const colorNode = Fn(() => {
		const found = shells ? dot4().toVar() : null;
		const luck = (found ? vec4(found.yzw, 0.5) : kind).toVar();
		// a single hair under a pixel wide has no quirks of its own, or it stands out light or dark (furShader.js open())
		const quirk = found ? float(1) : mix(mix(0.35, 1, smoothstep(0.6, 2.5, card.y)).mul(mix(0.3, 1, live('fuDeep'))), 1, time.z);
		const broad = mix(smoothstep(0.6, 2.5, card.y), 1, time.z); // thinner than a pixel, a hair is not dark at its root and bright at its tip: it glittered over dark stripes
		// a thin hair keeps less of its pale tip, as in the standard view (furShader.js tipped); the undercoat keeps the tone
		const shade = mix(materialColor.rgb, tipColour.xyz, (thin ? tipColour.w.mul(0.55) : tipColour.w).mul(smoothstep(0.25, 1, found ? dotAlong() : along)).mul(found ? 1 : mix(mix(0.6, 1, smoothstep(1, 4, card.y)), 1, time.z)))
			.mul(luck.x.mul(2).sub(1).mul(0.5).add(luck.y.mul(2).sub(1).mul(0.6).mul(smoothstep(0.03, 0.4, along))).mul(b.x).mul(quirk).add(1))
			.mul(found ? mix(0.45, 1.15, along) : mix(mix(mix(0.62, 0.45, broad), 0.95, plain), mix(mix(0.96, 1.15, broad), 1, plain), along))
			.toVar();
		if (thin) {
			// it starts in the colour of the skin, and no end is much lighter or darker (furShader.js THIN_LIGHT)
			const own3 = mix(materialColor.rgb, tipColour.xyz, tipColour.w.mul(0.55).mul(smoothstep(0.25, 1, along))).toVar();
			shade.assign(mix(mix(shade, clamp(shade, own3.mul(0.9), own3.mul(1.05)), smoothstep(0, 0.5, along)), own3, born()));
		}

		if (found) shade.mulAssign(found.x);
		else {
			// a blade near the eye: its fold, some yellower, a few dry (furShader.js BLADE)
			const leaf = shade.mul(mix(1, smoothstep(0, 0.35, abs(card.x)).mul(0.34).add(card.x.mul(0.1)).add(0.8), smoothstep(2, 6, card.y))).mul(mix(vec3(0.86, 1, 0.9), vec3(1.22, 1.04, 0.8), luck.x)).toVar();
			leaf.assign(mix(leaf, vec3(0.38, 0.29, 0.12), smoothstep(0.88, 0.94, luck.w).mul(smoothstep(0.1, 0.5, along)).mul(0.65)));
			shade.assign(select(time.z.greaterThan(0.5), leaf, shade));
			shade.addAssign(vec3(0.022, 0.017, 0.014).mul(hangs).mul(along).mul(luck.y.mul(1.6).add(0.6))); // black hair is never black
		}
		return pow(max(shade, vec3(1e-4)), vec3(own.mul(0.15).add(1))).mul(float(1).sub(own.mul(0.62)));
	})();
	const normalNode = Fn(() => {
		const n = normalize(outward).toVar();
		// The undercoat is lit as the skin it stands on: turned from the way it lies, fur that points at the sun is black (above a cat's
		// eye, on its ear). Single hairs keep half of that turn, it is the depth between the tufts; a blade of grass keeps nearly all.
		if (!shells) {
			const T2 = normalize(tangent);
			n.assign(normalize(n.sub(T2.mul(dot(n, T2)).mul(mix(0.5, 0.8, time.z)))));
			// it starts lit as the skin is: by its own normal that start was up to 40 % too light. Not wholly, a cat's chin got dark ones then
			if (thin) n.assign(normalize(mix(n, normalize(outward), born().mul(0.88))));
		}
		return normalize(cameraViewMatrix.mul(vec4(n, 0)).xyz);
	})();
	// the undercoat is matt, as in the standard view: with a gloss it has a pale film
	// How much a hair shines is the coat's own setting, and a thin one shines less: else pale tips glitter over dark stripes. Grass as it was.
	const glint = mix(clamp(a.x.mul(1.5).add(own), 0, 1).mul(mix(0.35, 1, smoothstep(0.6, 2.5, card.y))), 1, time.z);
	const roughnessNode = shells ? float(1) : mix(1, clamp(sqrt(a.y.mul(float(1).sub(own.mul(0.45)))).add(0.15), 0.3, 1), glint);
	// A coat's own shadow on itself is in its colour. The map's is too coarse for hairs: it lay over an ear and a cheek with a hard edge. So it is
	// asked over the coat, where only other things throw a shadow (furShader.js coatVertex); grass as it was.
	const receivedShadowPositionNode = field ? null : T.positionWorld.add(normalize(outward).mul(form.x.mul(20).add(time.w)).mul(float(1).sub(time.z)));
	const nodes = { ...(receivedShadowPositionNode ? { receivedShadowPositionNode } : {}), positionNode: shells ? layer() : hair(), normalNode, colorNode, roughnessNode };
	return shells ? { ...nodes, maskNode: dot4().x.greaterThan(0.1).and(skin.w.greaterThan(0.004)) } : nodes;
}
