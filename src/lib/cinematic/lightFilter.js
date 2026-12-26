// THE CINEMATIC VIEW'S LIGHT FILTER (lazy, with pipeline.js): takes the grain out of Global light.
//
// SSGI looks at a few directions per pixel and turns them every frame (a pattern of 12), so its bounced light and its
// contact shading arrive as noise. TRAA cannot average it away: it trims its history to what the pixels around
// show NOW, which is the noise itself, so a still camera stayed as grainy after 15 s as after 2. Here both are kept
// together (bounce rgb, shading a) and:
//   1. one very bright sample is brought down to what its neighbours show (the white sparkles)
//   2. added up over the last MOST frames along the motion vectors; a pixel that shows another surface than it
//      did (its depth says so) starts again, and history far outside what is around it now is pulled back in (no trails)
//   3. smoothed over the pixels beside it that lie on the same surface (same plane, same way up), wide while a pixel
//      is new, narrow once it has added up; settled pixels count for more than new ones, and new ones get a far-reaching
//      round of their own first (a strip just uncovered is wider than the smoothing). Only the LIGHT is smoothed: textures and edges come from the colour image.
// The filter sits between SSGI and the picture: lit = colour x shading + diffuse x bounce, as before.

/** frames that count: two rounds of SSGI's pattern */
const MOST = 24;
/** the smoothing: taps to each side, and their distance in pixels of a 720-line picture for a new and for an old pixel;
 * `reach` = that distance in the round before it, only for pixels younger than half of MOST (what a moving camera has just uncovered) */
const BLUR = { taps: 4, wide: 2.5, narrow: 1.25, reach: 6 };

/**
 * @param {{ W: any, T: any, ssgi: any, depth: any, normal: any, velocity: any, projInv: any }} o `normal` samples view-space normals by uv
 * @returns {{ node: any, light: any }} `light` = bounce (rgb) + shading (a), a vec4 for this pixel; `node` holds the targets (dispose)
 */
export function lightFilter({ W, T, ssgi, depth, normal, velocity, projInv }) {
	const { Fn, float, vec2, vec4, max, min, abs, exp, sqrt, select, luminance } = T;
	const gi = ssgi.getGINode();
	const ao = ssgi.getAONode();
	const size = T.uniform(new W.Vector2(1, 1));
	/** one pixel of SSGI's own (maybe smaller) picture */
	const texel = T.uniform(new W.Vector2(1, 1));
	const quad = new W.QuadMesh();
	const buf = new W.Vector2();
	/** light (rgba) + distance and frame count (rg), this frame's and the last one's */
	const rounds = [0, 1].map(() => {
		const rt = new W.RenderTarget(1, 1, { depthBuffer: false, count: 2, type: W.HalfFloatType });
		rt.textures[0].name = 'light';
		rt.textures[1].name = 'age';
		rt.textures[1].format = W.RGFormat;
		return rt;
	});
	const smooth = [0, 1].map(() => new W.RenderTarget(1, 1, { depthBuffer: false, type: W.HalfFloatType }));
	const was = { light: T.texture(rounds[0].textures[0]), age: T.texture(rounds[0].textures[1]) };
	const now = { light: T.texture(rounds[1].textures[0]), age: T.texture(rounds[1].textures[1]) };
	const place = (/** @type {any} */ uv) => T.getViewPosition(uv, depth.sample(uv).x, projInv);
	const raw = (/** @type {any} */ uv) => vec4(gi.sample(uv).rgb, ao.sample(uv).r);

	const outLight = T.property('vec4');
	const outAge = T.property('vec4');
	const gather = Fn(() => {
		const uv = T.uv();
		const z = place(uv).z.negate().toVar();
		const slope = T.fwidth(z).toVar();
		const seen = raw(uv).toVar();
		/** @type {any} */
		let sum = vec4(0);
		/** @type {any} */
		let sq = vec4(0);
		for (const [x, y] of [[-1, -1], [0, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [0, 1], [1, 1]]) {
			const s = raw(uv.add(texel.mul(vec2(x, y)))).toVar();
			sum = sum.add(s);
			sq = sq.add(s.mul(s));
		}
		const mean = sum.div(8).toVar();
		const spread = sqrt(max(sq.div(8).sub(mean.mul(mean)), 0)).toVar();
		const top = luminance(mean.rgb).mul(2).add(0.01);
		seen.assign(vec4(seen.rgb.mul(min(top.div(max(luminance(seen.rgb), 1e-4)), 1)), seen.a));
		const from = uv.sub(velocity.sample(uv).xy.mul(vec2(0.5, -0.5))).toVar();
		const age = was.age.sample(from).toVar();
		const inside = from.x.greaterThan(0).and(from.x.lessThan(1)).and(from.y.greaterThan(0)).and(from.y.lessThan(1));
		const same = inside.and(abs(age.x.sub(z)).lessThan(z.mul(0.04).add(slope.mul(2))));
		const n = select(same, min(age.y.add(1), MOST), float(1)).toVar();
		const slack = spread.mul(2.5).add(0.02);
		const kept = T.clamp(was.light.sample(from), mean.sub(slack), mean.add(slack));
		outLight.assign(T.mix(kept, seen, float(1).div(n)));
		outAge.assign(vec4(z, n, 0, 1));
		return vec4(0);
	});

	/** one direction of the smoothing @param {any} tex @param {number} x @param {number} y @param {boolean} [far] the round for new pixels only */
	const along = (tex, x, y, far = false) =>
		Fn(() => {
			const uv = T.uv();
			const mid = tex.sample(uv).toVar();
			const settled = (/** @type {any} */ at) => now.age.sample(at).y.div(MOST).max(1 / MOST);
			const grown = settled(uv).toVar();
			const out = mid.toVar();
			const run = () => {
				const p = place(uv).toVar();
				const up = normal.sample(uv).toVar();
				const gap = far ? float(BLUR.reach) : T.mix(BLUR.wide, BLUR.narrow, grown);
				const step = vec2(x, y).mul(gap).mul(size.y.div(720)).div(size).toVar();
				const near = float(-1).div(p.z.negate().mul(0.01)).toVar();
				// a pixel counts by the frames it has added up: one just uncovered takes its light from settled ones beside it
				const all = mid.mul(grown).toVar();
				const weight = grown.toVar();
				for (let i = 1; i <= BLUR.taps; i++)
					for (const side of [-1, 1]) {
						const at = uv.add(step.mul(i * side));
						const s = tex.sample(at).toVar();
						const flat = exp(abs(T.dot(place(at).sub(p), up)).mul(near));
						const facing = max(T.dot(normal.sample(at), up), 0).pow(16);
						const alike = exp(abs(s.a.sub(mid.a)).mul(grown).mul(-3));
						const w = flat.mul(facing).mul(alike).mul(settled(at)).mul(Math.exp((-i * i) / (BLUR.taps * 1.5))).toVar();
						all.addAssign(s.mul(w));
						weight.addAssign(w);
					}
				out.assign(all.div(weight));
			};
			if (far) T.If(grown.lessThan(0.5), run);
			else run();
			return out;
		})();

	class LightFilterNode extends W.Node {
		constructor() {
			super('vec4');
			this.updateBeforeType = W.NodeUpdateType.FRAME;
			this.first = named('light-gather');
			/** @type {[string, any, any][]} the smoothing's own draws, in order: name, its program, the picture it draws */
			this.steps = [['light-far-x', () => along(now.light, 1, 0, true), smooth[0]], ['light-far-y', () => along(T.texture(smooth[0].texture), 0, 1, true), smooth[1]], ['light-smooth', () => along(T.texture(smooth[1].texture), 1, 0), smooth[0]]];
			this.rest = this.steps.map(([n]) => named(n));
			/** @type {any} */
			this.state = undefined;
			this.fresh = true;
		}
		/** @param {any} frame */
		updateBefore(frame) {
			const r = frame.renderer;
			frame.updateBeforeNode(ssgi);
			r.getDrawingBufferSize(buf);
			if (!buf.equals(size.value) || this.fresh) {
				size.value.copy(buf);
				for (const rt of [...rounds, ...smooth]) rt.setSize(buf.x, buf.y);
				this.fresh = true;
			}
			const own = ssgi._ssgiRenderTarget;
			texel.value.set(1 / own.width, 1 / own.height);
			rounds.reverse();
			was.light.value = rounds[0].textures[0];
			was.age.value = rounds[0].textures[1];
			now.light.value = rounds[1].textures[0];
			now.age.value = rounds[1].textures[1];
			this.state = W.RendererUtils.resetRendererState(r, this.state);
			if (this.fresh) {
				// an age of nothing: every pixel starts from what it sees
				r.setClearColor(0x000000, 0);
				r.setRenderTarget(rounds[0]);
				r.clear();
				this.fresh = false;
			}
			quad.material = this.first;
			quad.name = 'light-gather';
			r.setRenderTarget(rounds[1]);
			quad.render(r);
			this.steps.forEach(([name, , rt], i) => {
				quad.material = this.rest[i];
				quad.name = name;
				r.setRenderTarget(rt);
				quad.render(r);
			});
			r.setRenderTarget(null);
			W.RendererUtils.restoreRendererState(r, this.state);
		}
		/** @param {any} builder */
		setup(builder) {
			ao.build(builder);
			const shared = T.context(builder.getSharedContext());
			this.first.contextNode = shared;
			this.first.colorNode = gather();
			this.first.outputNode = T.outputStruct(outLight, outAge);
			this.first.needsUpdate = true;
			this.steps.forEach(([, make], i) => {
				this.rest[i].contextNode = shared;
				this.rest[i].fragmentNode = make();
				this.rest[i].needsUpdate = true;
			});
			return along(T.texture(smooth[0].texture), 0, 1);
		}
		dispose() {
			super.dispose();
			for (const rt of [...rounds, ...smooth]) rt.dispose();
			this.first.dispose();
			for (const m of this.rest) m.dispose();
		}
	}
	/** @param {string} name */
	function named(name) {
		const m = new W.NodeMaterial();
		m.name = name;
		return m;
	}
	const node = new LightFilterNode();
	return { node, light: T.nodeObject(node) };
}
