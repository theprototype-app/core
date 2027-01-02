// RAIN AND WETNESS IN THE CINEMATIC VIEW (lazy: the view's chunk). The WebGPU renderer cannot run the GLSL block of
// weather/wetShader.js, so the same numbers (WET, the shelter map) are read here by TSL nodes: the same puddles in the
// same places, dry under the same roofs. A marked material gets a colour, roughness and normal node for as long as the
// view is on; the falling rain gets a twin through fxCover.js. The WebGL context is gone while the view is on, so the
// shelter map is drawn by this renderer too (setShelterDrawer).
//
// One lobe: the water replaces the surface's own shine, as the standard view does on a phone. The view's screen-space
// reflections read the roughness and the normal, which is what makes a puddle a mirror here.
import { WET } from '../weather/wetShader.js';
import { wetMarks, setShelterDrawer } from '../weather/wetRuntime.js';
import { RAIN_BOX } from '../weather/rainFall.js';
import { reliefLive } from '../relief/reliefGate.js';

/** @param {{ W: any, T: any, renderer?: any }} o three/webgpu, three/tsl, the view's renderer */
export function createWetCover({ W, T, renderer }) {
	const {
		Fn, uniform, uniformArray, attribute, texture, varying, select, float, vec2, vec3, vec4, mix, clamp, pow, exp, sin, abs, step, floor, fract,
		smoothstep, dot, cross, max, min, mod, length, distance, normalize, positionGeometry, positionWorld, positionView, normalWorldGeometry, normalViewGeometry,
		negateOnBackSide, cameraPosition, cameraViewMatrix, cameraProjectionMatrix, materialColor, materialRoughness, materialMetalness, materialNormal, materialSheen
	} = T;

	// ---- the numbers ---------------------------------------------------------------------------------------------
	const vectors = Array.from({ length: 8 }, () => new W.Vector4());
	const wet = uniformArray(vectors, 'vec4');
	const dryMap = new W.DataTexture(new Uint8Array(4), 1, 1);
	dryMap.needsUpdate = true;
	const map = texture(dryMap);
	const V = (/** @type {number} */ i) => wet.element(i);

	// ---- the shelter map -----------------------------------------------------------------------------------------
	/** @type {any} */
	let target = null;
	/** a roof -> what stands for it in the height picture (kept, so a redraw makes no new GPU objects) @type {Map<any, any>} */
	const proxies = new Map();
	const heights = new W.Scene();
	heights.matrixWorldAutoUpdate = false;
	const range = uniform(new W.Vector2(0, 1));
	const heightMaterial = new W.MeshBasicNodeMaterial({ side: W.DoubleSide });
	heightMaterial.fog = false;
	heightMaterial.colorNode = vec4(positionWorld.y.sub(range.x).div(range.y), 0, 0, 1);

	/** @param {{ list: any[], camera: any, min: number, height: number, px: number }} job */
	function drawShelter(job) {
		try {
			return drawHeights(job);
		} catch (e) {
			errors.push(String(/** @type {any} */ (e)?.message ?? e).slice(0, 200));
			return null;
		}
	}

	/** @type {string[]} */
	const errors = [];
	/** @param {{ list: any[], camera: any, min: number, height: number, px: number }} job */
	function drawHeights({ list, camera, min: low, height, px }) {
		if (target && target.width !== px) {
			target.dispose();
			target = null;
		}
		target ??= new W.RenderTarget(px, px, { type: W.HalfFloatType, format: W.RedFormat, minFilter: W.NearestFilter, magFilter: W.NearestFilter, generateMipmaps: false });
		const live = new Set(list);
		for (const [o, p] of proxies) {
			if (live.has(o) && p.geometry === o.geometry) continue;
			p.removeFromParent();
			proxies.delete(o);
		}
		for (const o of list) {
			let p = proxies.get(o);
			if (!p) {
				p = o.isInstancedMesh ? new W.InstancedMesh(o.geometry, heightMaterial, 0) : new W.Mesh(o.geometry, heightMaterial);
				p.matrixAutoUpdate = false;
				p.frustumCulled = false;
				heights.add(p);
				proxies.set(o, p);
			}
			if (o.isInstancedMesh) {
				p.instanceMatrix = o.instanceMatrix;
				p.count = o.count;
			}
			p.matrixWorld.copy(o.matrixWorld);
		}
		range.value.set(low, height);
		// a camera of its own: this renderer writes its depth convention on the one it draws with
		const cam = camera.clone();
		cam.matrixWorld.copy(camera.matrixWorld);
		cam.matrixWorldInverse.copy(camera.matrixWorldInverse);
		const was = renderer.getRenderTarget();
		const outputs = renderer.getMRT();
		const colour = renderer.getClearColor(new W.Color());
		const alpha = renderer.getClearAlpha();
		try {
			renderer.setRenderTarget(target);
			renderer.setMRT(null); // while the view is being prepared its outputs are set: none of them is in this picture, and a program without one switched the view off
			renderer.setClearColor(0x000000, 0);
			renderer.render(heights, cam);
		} finally {
			renderer.setRenderTarget(was);
			renderer.setMRT(outputs);
			renderer.setClearColor(colour, alpha);
		}
		map.value = target.texture;
		return target.texture;
	}

	// ---- the surface: wetShader.js, line for line ----------------------------------------------------------------
	const hash = Fn((/** @type {any[]} */ [at]) => {
		const p = fract(at.mul(0.1031)).toVar();
		p.addAssign(dot(p, p.zyx.add(31.32)));
		return fract(p.x.add(p.y).mul(p.z));
	});
	const noise = Fn((/** @type {any[]} */ [p]) => {
		const i = floor(p).toVar();
		const r = fract(p);
		const f = r.mul(r).mul(float(3).sub(r.mul(2))).toVar();
		const at = (/** @type {number} */ x, /** @type {number} */ y, /** @type {number} */ z) => hash(i.add(vec3(x, y, z)));
		return mix(mix(mix(at(0, 0, 0), at(1, 0, 0), f.x), mix(at(0, 1, 0), at(1, 1, 0), f.x), f.y), mix(mix(at(0, 0, 1), at(1, 0, 1), f.x), mix(at(0, 1, 1), at(1, 1, 1), f.x), f.y), f.z);
	});
	/** the map's place for a world xz: this renderer's targets start at the TOP, so v runs along +z @param {any} xz */
	const mapUv = (xz) => xz.sub(V(1).xy).mul(V(1).z).add(0.5);
	/** @param {any} at */
	const outside = (at) => at.x.lessThan(0).or(at.y.lessThan(0)).or(at.x.greaterThan(1)).or(at.y.greaterThan(1));

	const openTo = Fn((/** @type {any[]} */ [p, n]) => {
		const at = mapUv(p.xz.add(n.xz.mul(0.95))).toVar();
		const h = p.y.sub(V(2).x).add(0.25).div(max(V(2).y, 1e-3)).toVar();
		const px = vec2(float(1.25).div(vec2(map.size(0)))).toVar();
		const tap = (/** @type {number} */ x, /** @type {number} */ y) => step(map.sample(at.add(px.mul(vec2(x, y)))).level(0).r, h);
		const open = tap(0.4, -1).add(tap(-1, -0.4)).add(tap(-0.4, 1)).add(tap(1, 0.4)).mul(0.25);
		return select(V(1).w.lessThan(0.5).or(outside(at)), float(1), open);
	});

	const rings = Fn((/** @type {any[]} */ [p, t, seed]) => {
		const cell = floor(p).toVar();
		const beat = t.mul(1.25).add(hash(vec3(cell, seed))).toVar();
		const age = fract(beat).toVar();
		const turn = floor(beat);
		const c = vec2(hash(vec3(cell, seed.add(turn))), hash(vec3(cell.yx, seed.add(7).add(turn)))).mul(0.4).add(0.3);
		const d = fract(p).sub(c).toVar();
		const r = length(d).toVar();
		const x = r.sub(age.mul(0.3)).mul(40).toVar();
		const left = float(1).sub(age);
		return d.div(max(r, 1e-3)).mul(sin(x)).mul(exp(x.mul(x).mul(-0.08))).mul(left).mul(left);
	});

	/**
	 * How much water stands on this point: x = film, y = pool, and the slope of its top (world xz) in z and w.
	 * @param {any} own uniform vec3 (always this wet, rain reaches it, it is skin) or null
	 * @param {((pool: any) => any) | null} [held] a surface with low spots of its own says where the pool lies (reliefCover.js) */
	const waterOn = (own, held = null) =>
		Fn(() => {
			const p = positionWorld.toVar();
			const n = negateOnBackSide(normalWorldGeometry).toVar();
			const up = n.y;
			const sky = openTo(p, n).mul(smoothstep(-0.6, 0.05, up)).toVar();
			const grain = noise(p.mul(1.1)).mul(0.65).add(noise(p.mul(4.7)).mul(0.35)).toVar();
			const amount = V(0).x.mul(sky).toVar();
			const stand = V(0).y.mul(sky).toVar();
			for (let i = 0; i < 4; i++) {
				const force = V(7).element(i);
				const zone = V(3 + i);
				const far = distance(p, zone.xyz).div(max(zone.w, 1e-3)).add(grain.sub(0.5).mul(0.12));
				const reach = abs(force).mul(float(1).sub(smoothstep(0.55, 1, far))).toVar();
				const dries = force.lessThan(0);
				amount.assign(select(dries, amount.mul(float(1).sub(reach)), max(amount, reach)));
				stand.assign(select(dries, stand.mul(float(1).sub(reach)), max(stand, reach.mul(0.6))));
			}
			if (own) {
				amount.assign(max(amount.mul(own.y), own.x));
				stand.mulAssign(own.y);
			}
			const from = grain.mul(0.55);
			const film = smoothstep(from, from.add(0.45), amount).toVar();
			const low = noise(vec3(p.x.mul(0.45), 3, p.z.mul(0.45))).mul(0.7).add(noise(vec3(p.x.mul(1.7), 9, p.z.mul(1.7))).mul(0.3)).toVar();
			const pool = smoothstep(low.sub(0.03), low.add(0.05), stand.mul(0.95)).mul(smoothstep(0.93, 0.985, up)).mul(step(1e-4, stand)).toVar();
			if (held) pool.assign(held(pool));
			film.assign(max(film, pool));

			const near = float(1).sub(smoothstep(8, 22, length(positionView)));
			const falls = V(0).w;
			const slope = rings(p.xz.mul(2.6), V(0).z, float(1))
				.add(rings(p.xz.mul(3.7).add(0.37), V(0).z.add(0.4), float(5)))
				.mul(pool.mul(near).mul(min(falls.mul(1.5), 1)).mul(0.35))
				.toVar();
			// steep faces: running streaks
			const steep = float(1).sub(smoothstep(0.25, 0.6, abs(up)));
			const side = normalize(vec3(n.z.add(1e-4), 0, n.x.negate())).toVar();
			const along = dot(p, side).mul(14).toVar();
			const x = along.add(noise(vec3(p.y.mul(3), 2, floor(along))).mul(0.6)).toVar();
			const h = hash(vec3(floor(x), 11, 3)).toVar();
			const run = fract(p.y.mul(0.5).add(V(0).z.mul(floor(h.mul(4)).mul(0.1).add(0.1))).add(h)).toVar();
			const at = fract(x).sub(0.5).toVar();
			const streak = smoothstep(0.1, 0.32, abs(at)).oneMinus().mul(smoothstep(0, 0.03, run)).mul(smoothstep(0.1, 0.55, run).oneMinus()).mul(step(0.3, h));
			slope.addAssign(side.xz.mul(at.mul(4).mul(streak).mul(steep).mul(film).mul(near).mul(min(falls.add(0.25), 1))));
			return vec4(film, pool, slope);
		})().toVar();

	/** the plain case is one graph shared by every material */
	const open = waterOn(null);

	/** How high rain stands between the stones of a deep relief, 0 to 1 of its depth (reliefShader.js tpRelPool) @param {any} own */
	const levelOn = (own) =>
		Fn(() => {
			const p = positionWorld.toVar();
			const n = negateOnBackSide(normalWorldGeometry).toVar();
			const flat = smoothstep(0.93, 0.985, n.y);
			const stand = V(0).y.mul(flat).mul(openTo(p, n)).toVar();
			if (own) stand.mulAssign(own.y);
			for (let i = 0; i < 4; i++) {
				const force = V(7).element(i);
				const zone = V(3 + i);
				const reach = abs(force).mul(float(1).sub(smoothstep(0.55, 1, distance(p, zone.xyz).div(max(zone.w, 1e-3))))).mul(flat).toVar();
				stand.assign(select(force.lessThan(0), stand.mul(float(1).sub(reach)), max(stand, reach.mul(0.6))));
			}
			return float(1).sub(exp(stand.mul(-2.4))).mul(noise(vec3(p.x.mul(0.45), 3, p.z.mul(0.45))).mul(0.3).add(0.7));
		})().toVar();

	/**
	 * A surface with its water on it.
	 * @param {any} m @param {any} own @param {{ color: any, roughness: any, metalness: any, normal: any }} on the dry surface
	 * @param {((pool: any) => any) | null} [held] */
	function soak(m, own, { color, roughness, metalness, normal }, held = null) {
		const water = own || held ? waterOn(own, held) : open;
		const film = water.x;
		const pool = water.y;
		const cloth = m.sheen > 0;
		const porous = cloth ? float(0.9) : clamp(roughness.sub(0.2).mul(1.5), 0, 1).mul(float(1).sub(metalness));
		const dark = film.mul(porous);
		const base = vec4(color);
		const tint = pow(max(base.rgb, vec3(1e-4)), vec3(dark.mul(0.5).add(1))).mul(float(1).sub(dark.mul(0.42))).mul(float(1).sub(pool.mul(0.5)));
		m.colorNode = vec4(own ? mix(tint, base.rgb.mul(float(1).sub(film.mul(0.22))), own.z) : tint, base.a); // z: skin beside a head with hair (weather/wetSkin.js)
		// deep relief: water runs off the steep sides of a stone, as a mirror there they would flash white in the sun
		const gloss = held ? film.mul(smoothstep(0.6, 0.95, dot(normal, negateOnBackSide(normalViewGeometry)))) : film;
		m.roughnessNode = mix(mix(roughness, roughness.mul(0.3).add(0.1), gloss), float(0.06), pool);
		const top = normalize(negateOnBackSide(normalViewGeometry).add(cameraViewMatrix.mul(vec4(water.z, 0, water.w, 0)).xyz));
		m.normalNode = normalize(mix(normal, top, max(pool, film.mul(0.4))));
		if (cloth) m.sheenNode = materialSheen.mul(float(1).sub(film.mul(0.8)));
		m.needsUpdate = true;
	}
	/** @param {any} m @param {any} own */
	const dress = (m, own) => soak(m, own, { color: materialColor, roughness: materialRoughness, metalness: materialMetalness, normal: materialNormal });

	/** material -> the object's own amount it was built with (null = none) @type {Map<any, any>} */
	const dressed = new Map();
	/** the same for the materials reliefCover.js draws @type {Map<any, any>} */
	const onRelief = new Map();
	/** @param {any} m */
	function undress(m) {
		for (const k of ['colorNode', 'roughnessNode', 'normalNode', 'sheenNode']) delete m[k];
		Object.assign(m, m.scalpNodes?.());
		m.needsUpdate = true;
		dressed.delete(m);
	}

	// ---- the falling rain: rainFall.js ----------------------------------------------------------------------------
	const { wide, high, fall } = RAIN_BOX;
	/** @param {any} xz */
	const topAt = (xz) => {
		const at = mapUv(xz);
		const h = map.sample(at).level(0).r;
		return select(V(1).z.lessThanEqual(0).or(outside(at)), float(-1e4), V(2).x.add(h.mul(V(2).y)));
	};
	/** the box travels with the viewer, the drops do not @param {any} xz */
	const round = (xz) => mod(xz.sub(cameraPosition.xz).add(wide / 2), wide).sub(wide / 2).add(cameraPosition.xz);

	/** @param {any} src the layer's ShaderMaterial @param {boolean} splash @param {{ material: () => any, place: (m: any, clip: any, opacity: any) => void }} fx */
	function rainMaterial(src, splash, fx) {
		const seed = attribute('seed', 'vec4');
		const corner = positionGeometry.xy;
		const light = uniform(1).onRenderUpdate(() => src.uniforms.uLight.value);
		const v = varying(corner.mul(2));
		/** @type {any} */ let p;
		/** @type {any} */ let fade;
		/** @type {any} */ let shape;
		if (splash) {
			const beat = V(0).z.mul(3).add(seed.w);
			const age = fract(beat);
			const turn = mod(floor(beat), 97);
			const xz = round(fract(seed.xz.add(vec2(0.618034, 0.381966).mul(turn))).mul(wide));
			const y = topAt(xz);
			const far = length(vec3(xz.x, y, xz.y).sub(cameraPosition));
			const at = xz.add(corner.mul(age.mul(0.1).add(0.03)));
			p = vec3(at.x, y.add(0.012), at.y);
			fade = float(1).sub(age).mul(smoothstep(4, wide / 2, far).oneMinus()).mul(step(-9e3, y));
			shape = smoothstep(0.1, 0.35, abs(length(v).sub(0.75))).oneMinus().mul(0.4);
		} else {
			const xz = round(seed.xz.mul(wide));
			const y = mod(seed.y.mul(high).sub(V(0).z.mul(fall)).sub(cameraPosition.y).add(high / 2), high).sub(high / 2).add(cameraPosition.y);
			const c = vec3(xz.x, y, xz.y);
			const far = length(c.sub(cameraPosition));
			const side = normalize(cross(vec3(0, 1, 0), c.sub(cameraPosition)).add(vec3(1e-5, 0, 0)));
			p = c.add(side.mul(corner.x).mul(far.mul(0.0011).add(0.004))).add(vec3(0, corner.y.mul(seed.w.mul(0.35).add(0.35)), 0));
			const roofed = V(1).w.greaterThan(0.5).and(p.y.lessThan(topAt(p.xz)));
			fade = select(roofed, float(0), smoothstep(5, wide / 2, far).oneMinus().mul(smoothstep(0.3, 1.2, far)).mul(seed.w.mul(0.5).add(0.5)));
			shape = float(1).sub(abs(v.x)).mul(float(1).sub(v.y.mul(v.y))).mul(0.34);
		}
		const m = fx.material();
		m.colorNode = vec3(light);
		fx.place(m, cameraProjectionMatrix.mul(cameraViewMatrix.mul(vec4(p, 1))), shape.mul(varying(fade)));
		m.alphaTest = 1e-3;
		m.fog = false;
		return m;
	}

	if (renderer) setShelterDrawer(drawShelter);

	return {
		rainMaterial,
		/** every frame: the numbers, and the materials that turned wet or dry since */
		scan() {
			for (let i = 0; i < 8; i++) vectors[i].fromArray(WET, i * 4);
			const { materials, own } = wetMarks();
			for (const m of [...dressed.keys()]) if (!materials.has(m)) undress(m);
			/** @type {Map<any, any>} */
			const amounts = new Map();
			for (const [mesh, value] of own) for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) amounts.set(m, value);
			onRelief.clear();
			for (const m of materials.keys()) {
				const value = amounts.get(m) ?? null;
				// deep relief writes the same nodes: it asks for the water and lays it on itself
				if (reliefLive.marks.has(m)) {
					if (dressed.has(m)) undress(m);
					onRelief.set(m, value);
					continue;
				}
				// a head under long hair knows its own water (hairCover.js scalpLook): its colour stays, or its parting and its skin turn orange
				const scalp = m.scalpNodes?.() ?? null;
				if (dressed.has(m) && dressed.get(m) === value && (!scalp || m.colorNode === scalp.colorNode)) continue;
				dress(m, value && uniform(value));
				if (scalp) Object.assign(m, scalp);
				dressed.set(m, value);
			}
		},
		undo() {
			// the standard view's renderer is not back yet: nobody draws until giveBack
			if (renderer) setShelterDrawer(() => null);
			for (const m of [...dressed.keys()]) undress(m);
			for (const p of proxies.values()) p.removeFromParent();
			proxies.clear();
			heightMaterial.dispose();
			target?.dispose();
			dryMap.dispose();
		},
		/** the water of a material with deep relief: undefined = dry, null = the scene's, else the object's own amount @param {any} m */
		reliefWater: (m) => onRelief.get(m),
		/** its nodes were taken off by the relief's half @param {any} m */
		forget: (m) => void dressed.delete(m),
		levelOn,
		soak,
		/** the standard view can draw again */
		giveBack() {
			if (renderer) setShelterDrawer(null);
		},
		stats: () => ({ materials: dressed.size, roofs: proxies.size, errors: errors.slice(-5) })
	};
}
