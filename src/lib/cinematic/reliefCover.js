// DEEP RELIEF IN THE CINEMATIC VIEW (lazy: the view's chunk). The WebGPU renderer cannot run the GLSL of
// relief/reliefShader.js, so the same walk is built here from TSL nodes: the same stones in the same places, from the same
// height map, depth and switches. A marked material gets a colour, roughness, metal, glow, normal and ambient node for as
// long as the view is on. The relief shades itself from the sun when the sun is the scene's one shadow light (the view
// has one hook for all shadow lights and it does not say which light it is asked for).
import { normalizeRelief } from '../materialParamRules.js';
import { RELIEF_LEVELS, RELIEF_DEEPEST, reliefLive } from '../relief/reliefGate.js';

const { near: NEAR, far: FAR, refine: REFINE, shadow: SHADOW } = RELIEF_LEVELS.full;

/** @param {{ W: any, T: any, scene: any, wet?: any }} o three/webgpu, three/tsl, the scene, the rain's half (wetCover.js) */
export function createReliefCover({ W, T, scene, wet = null }) {
	const {
		Fn, If, Loop, Break, Discard, uniform, texture, uv, float, vec2, vec3, vec4, mix, clamp, max, min, dot, cross, length, normalize, smoothstep, log2, exp2, abs,
		dFdx, dFdy, positionView, normalViewGeometry, negateOnBackSide, materialColor, materialRoughness, materialMetalness, materialEmissive, normalMap, cameraViewMatrix, select, normalWorldGeometry
	} = T;

	const sunDir = uniform(new W.Vector3(0, 1, 0));
	/** the light whose shade the relief casts on itself, or null */
	function theSun() {
		/** @type {any[]} */
		const casters = [];
		scene.traverseVisible((/** @type {any} */ o) => o.isLight && o.castShadow && casters.push(o));
		return casters.length === 1 && casters[0].isDirectionalLight ? casters[0] : null;
	}

	/** a map's coordinates through its own tiling @param {any} t */
	const uvOf = (t) => uniform(t.matrix).mul(vec3(uv(t.channel ?? 0), 1)).xy.toVar();

	/** @param {any} m @param {{shadow: boolean, cut: boolean}} relief @param {boolean} sun */
	function dress(m, relief, sun) {
		const amount = wet?.reliefWater(m); // undefined = dry
		const rained = amount !== undefined;
		const own = amount ? uniform(amount) : null;
		// rain stands up to here: the walk ends on it, so its surface is flat and hides the ground
		const level = rained ? wet.levelOn(own) : null;
		const map = m.bumpMap;
		const depth = uniform(Math.min(m.bumpScale, RELIEF_DEEPEST)).onObjectUpdate(() => Math.min(m.bumpScale, RELIEF_DEEPEST));
		const at = uvOf(map);
		const dx = dFdx(at).toVar();
		const dy = dFdy(at).toVar();
		const px = dFdx(positionView).toVar();
		const py = dFdy(positionView).toVar();
		const n = normalize(negateOnBackSide(normalViewGeometry)).toVar();
		const flatN = normalize(cross(px, py)).toVar();
		const ra = cross(py, flatN).toVar();
		const rb = cross(flatN, px).toVar();
		// plane vector -> screen pixels (reliefShader.js tpRelA, tpRelB)
		const A = ra.div(dot(px, ra)).toVar();
		const B = rb.div(dot(py, rb)).toVar();
		const shift = (/** @type {any} */ d) => vec2(dot(A, d), dot(B, d));
		const size = vec2(texture(map).size(0));
		const lod = max(0, log2(max(dot(dx.mul(size), dx.mul(size)), dot(dy.mul(size), dy.mul(size)))).mul(0.5).sub(0.5)).toVar();
		const ground = (/** @type {any} */ p, /** @type {any} */ l = lod) => texture(map, p).level(l).x;
		const h = (/** @type {any} */ p) => (level ? max(ground(p), level) : ground(p));

		/** xy = the shift in pixels, z = the height found, w = the depth drawn */
		const found = Fn(() => {
			const eye = normalize(positionView.negate());
			const facing = max(dot(eye, n), 0.14).toVar();
			const full = shift(n.sub(eye.div(facing))).mul(depth).toVar();
			const amount = smoothstep(0.6, 2.5, max(length(full), depth.mul(max(length(A), length(B))))).toVar();
			const out = vec4(0, 0, 1, 0).toVar();
			If(amount.greaterThan(0).and(depth.greaterThan(0)), () => {
				const way = dx.mul(full.x).add(dy.mul(full.y)).mul(amount).toVar();
				const st = float(1).div(clamp(min(mix(float(FAR), float(NEAR), facing), length(way.mul(size)).mul(exp2(lod.negate())).add(3)), 3, FAR)).toVar();
				const t = float(0).toVar();
				const last = float(0).toVar();
				const hit = h(at).toVar();
				const was = hit.toVar();
				Loop(FAR, () => {
					If(t.oneMinus().lessThanEqual(hit).or(t.greaterThanEqual(1)), () => {
						Break();
					});
					last.assign(t);
					was.assign(hit);
					t.assign(min(t.add(st), 1));
					hit.assign(h(at.add(way.mul(t))));
				});
				const lo = last.toVar();
				const hi = t.toVar();
				const dLo = lo.oneMinus().sub(was).toVar();
				const dHi = hi.oneMinus().sub(hit).toVar();
				Loop(REFINE, () => {
					t.assign(mix(lo, hi, clamp(dLo.div(max(dLo.sub(dHi), 1e-5)), 0.1, 0.9)));
					const d = t.oneMinus().sub(h(at.add(way.mul(t)))).toVar();
					If(d.greaterThan(0), () => {
						lo.assign(t);
						dLo.assign(d);
					}).Else(() => {
						hi.assign(t);
						dHi.assign(d);
					});
				});
				out.assign(vec4(full.mul(amount).mul(t), t.oneMinus(), depth.mul(amount)));
			});
			return out;
		})().toVar();
		const deep = found.w;
		/** any coordinate at the point found @param {any} p */
		const moved = (p) => p.add(dFdx(p).mul(found.x)).add(dFdy(p).mul(found.y));
		/** @param {any} t */
		const read = (t) => {
			const p = uvOf(t);
			return texture(t, moved(p)).grad(dFdx(p), dFdy(p));
		};
		const here = at.add(dx.mul(found.x)).add(dy.mul(found.y)).toVar();

		const color = uniform(m.color).onObjectUpdate(() => m.color);
		const flat = vec4(materialColor);
		let rgb = m.map ? read(m.map).rgb.mul(color) : flat.rgb;
		if (relief.cut) {
			const raw = uv(0);
			const rim = abs(dFdx(raw)).add(abs(dFdy(raw)));
			const to = moved(raw);
			const inside = (/** @type {any} */ p, /** @type {any} */ e) => p.x.greaterThanEqual(e.x.negate()).and(p.y.greaterThanEqual(e.y.negate())).and(p.x.lessThanEqual(e.x.add(1))).and(p.y.lessThanEqual(e.y.add(1)));
			const gone = inside(raw, rim).and(inside(to, vec2(0)).not());
			const base = rgb;
			rgb = Fn(() => {
				Discard(gone);
				return base;
			})();
		}
		m.colorNode = vec4(rgb, flat.a);
		if (m.roughnessMap) m.roughnessNode = read(m.roughnessMap).g.mul(uniform(m.roughness).onObjectUpdate(() => m.roughness));
		if (m.metalnessMap) m.metalnessNode = read(m.metalnessMap).b.mul(uniform(m.metalness).onObjectUpdate(() => m.metalness));
		if (m.emissiveMap) m.emissiveNode = read(m.emissiveMap).rgb.mul(uniform(m.emissive).onObjectUpdate(() => m.emissive)).mul(uniform(m.emissiveIntensity).onObjectUpdate(() => m.emissiveIntensity));

		// the slope of the relief there, over the surface normal
		const gu = A.mul(dx.x).add(B.mul(dy.x));
		const gv = A.mul(dx.y).add(B.mul(dy.y));
		if (m.normalMap) m.normalNode = normalMap(read(m.normalMap), uniform(m.normalScale));
		else {
			const e = exp2(lod).div(size).toVar();
			const hu = h(here.add(vec2(e.x, 0))).sub(h(here.sub(vec2(e.x, 0)))).div(e.x.mul(2));
			const hv = h(here.add(vec2(0, e.y))).sub(h(here.sub(vec2(0, e.y)))).div(e.y.mul(2));
			m.normalNode = normalize(n.sub(gu.mul(hu).add(gv.mul(hv)).mul(deep)));
		}

		// a hollow sees less of the sky
		const top = log2(size.x);
		const metres = float(1).div(max(length(gu), 1e-6));
		const slope = max(0, ground(here, max(top.sub(3.5), lod)).sub(found.z)).mul(deep).div(metres.mul(0.09)).add(max(0, ground(here, max(top.sub(5.5), lod)).sub(found.z)).mul(deep).div(metres.mul(0.022)));
		const open = select(deep.greaterThan(0), float(1).div(slope.mul(1.3).add(1)), float(1));
		m.aoNode = m.aoMap ? read(m.aoMap).r.sub(1).mul(uniform(m.aoMapIntensity)).add(1).mul(open) : open;

		if (relief.shadow && sun) {
			const lit = Fn(() => {
				const toLight = normalize(cameraViewMatrix.mul(vec4(sunDir, 0)).xyz).toVar();
				const up = dot(toLight, n).toVar();
				const room = found.z.oneMinus().toVar();
				const dark = float(0).toVar();
				If(deep.greaterThan(0).and(up.greaterThan(0)).and(room.greaterThan(0.01)), () => {
					const ab = shift(toLight.div(max(up, 0.1)).sub(n)).mul(deep);
					const way = dx.mul(ab.x).add(dy.mul(ab.y)).toVar();
					Loop(SHADOW, (/** @type {any} */ { i }) => {
						const s0 = float(i).add(0.5).div(SHADOW);
						const s = s0.mul(s0.mul(0.5).add(0.5)).toVar();
						const over = h(here.add(way.mul(room).mul(s))).sub(found.z.add(room.mul(s))).sub(0.01);
						dark.assign(max(dark, over.mul(9).div(s.add(0.25)).mul(s.mul(0.6).oneMinus())));
					});
				});
				return clamp(dark, 0, 1).oneMinus().mul(select(deep.greaterThan(0), smoothstep(0, 0.06, up), float(1)));
			})().toVar();
			m.receivedShadowNode = (/** @type {any} */ shadow) => shadow.mul(lit);
		}
		if (rained)
			wet.soak(m, own, { color: m.colorNode, roughness: m.roughnessNode ?? materialRoughness, metalness: m.metalnessNode ?? materialMetalness, normal: m.normalNode }, (/** @type {any} */ pool) =>
				select(deep.greaterThan(0), smoothstep(-0.03, -0.005, level.sub(found.z)).mul(smoothstep(0.93, 0.985, normalWorldGeometry.y)).mul(level.greaterThan(0.001).select(1, 0)), pool)
			);
		m.needsUpdate = true;
	}

		/** an object's own amount is a vector that lives as long as the wetness does @type {WeakMap<object, number>} */
	const wetIds = new WeakMap();
	let nextId = 0;
	/** @param {object} v */
	const wetId = (v) => wetIds.get(v) ?? (wetIds.set(v, ++nextId), nextId);
	const NODES = ['sheenNode', 'colorNode', 'roughnessNode', 'metalnessNode', 'emissiveNode', 'normalNode', 'aoNode', 'receivedShadowNode'];
	/** material -> what it was built from @type {Map<any, string>} */
	const dressed = new Map();
	/** @type {string[]} */
	const errors = [];
	/** material -> the program key it came with (undefined = the class's own) @type {Map<any, any>} */
	const keys = new Map();
	/** The renderer shares one compiled state between materials whose graphs look alike, pictures included: a second wall
	 * would wear the first one's stones. The same material in the same state keeps its key, so going back is free.
	 * @param {any} m @param {string} sig */
	function ownKey(m, sig) {
		keys.set(m, Object.hasOwn(m, 'customProgramCacheKey') ? m.customProgramCacheKey : undefined);
		const key = 'relief|' + m.uuid + '|' + sig;
		m.customProgramCacheKey = () => key;
	}
	/** @param {any} m */
	function strip(m) {
		for (const k of NODES) delete m[k];
		if (!keys.has(m)) return;
		const was = keys.get(m);
		if (was) m.customProgramCacheKey = was;
		else delete m.customProgramCacheKey;
		keys.delete(m);
	}
	/** @param {any} m */
	function undress(m) {
		strip(m);
		m.needsUpdate = true;
		dressed.delete(m);
		wet?.forget(m); // still wet: the plain wet surface goes on again at its next scan
	}
	/** @type {any} */
	let sun = null;
	let sunAt = -1e9;
	const MAPS = ['map', 'bumpMap', 'normalMap', 'roughnessMap', 'metalnessMap', 'emissiveMap', 'aoMap'];

	return {
		/** every frame: the materials that took or lost relief, or a map, since */
		scan() {
			const marks = reliefLive.marks;
			for (const m of [...dressed.keys()]) if (!marks.has(m)) undress(m);
			if (!marks.size) return;
			// a second shadow light that blinks must not rebuild every material at its own pace
			if (performance.now() - sunAt > 1000) {
				sun = theSun();
				sunAt = performance.now();
			}
			if (sun) sunDir.value.setFromMatrixPosition(sun.matrixWorld).sub(new W.Vector3().setFromMatrixPosition(sun.target.matrixWorld)).normalize();
			for (const m of marks.keys()) {
				const relief = normalizeRelief(m.userData.relief);
				if (!relief || !m.bumpMap) continue;
				for (const k of MAPS) if (m[k]?.matrixAutoUpdate) m[k].updateMatrix();
				const water = wet?.reliefWater(m);
				const sig = [relief.shadow, relief.cut, !!sun, water === undefined ? 'dry' : water ? 'own' + wetId(water) : 'rain', ...MAPS.map((k) => m[k]?.uuid ?? '')].join('|');
				if (dressed.get(m) === sig) continue;
				if (dressed.has(m)) undress(m);
				try {
					ownKey(m, sig);
					dress(m, relief, !!sun);
				} catch (e) {
					// the plain material is still there to draw
					strip(m);
					errors.push(String(/** @type {any} */ (e)?.message ?? e).slice(0, 200));
				}
				dressed.set(m, sig);
			}
		},
		undo() {
			for (const m of [...dressed.keys()]) undress(m);
		},
		stats: () => ({ dressed: dressed.size, errors: errors.slice(-3) })
	};
}
