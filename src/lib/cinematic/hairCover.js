// LONG HAIR IN THE CINEMATIC VIEW (lazy: the view's chunk): hair/hairShader.js strandVertex as TSL nodes on the strands' own
// material, which the standard view never reads. Same guides, same strands, same places. The light is this view's own
// lobe on a normal that faces the eye along the strand, so the shine runs across the hair as it does there; the coloured
// second highlight has no lobe of its own here: the one highlight takes the hair's colour instead (a little metalness, by
// `soft`), and no light comes through one strand. How much hair is in the way of each light and of the sky is the same count
// (hair/hairCount.js), on this view's lights. `scalpLook` is the head under them.

import { THIN } from './hairLines.js';
import { wantsHand } from '../hair/hairMapShader.js';

/** how deep the gaps between dry curls are: 1 as they are, 1.5 clearly darker */
const CURL_DEPTH = 1;
/** how much light from hair to hair a hair gets that no lamp reaches */
const SHADE_FILL = 1.4;
/** ... and no more than this once it is multiplied by how bright the hair is: with the same as brown, light hair had no shade left under a chin */
const SHADE_MOST = 0.14;
/** ... and this share of it right under the head, all of it 0.8 of a head further down: evenly lit it was a flat sheet */
const SHADE_NEAR = 0.5;
/** ... and so many times more on soaked hair, whose paint is nearly black */
const SHADE_WET = 3;

/** @param {{ W: any, T: any }} o three/webgpu, three/tsl @param {Record<string, { value: any }>} u hairStrands.js uniforms
 * @param {boolean} [lines] for hairLines.js: the middle of each hair and its true width, not a ribbon a pixel wide
 * @returns {{ positionNode: any, normalNode: any, colorNode: any, roughnessNode: any, metalnessNode: any, aoNode: any, receivedShadowPositionNode: any, setupLightingModel: () => any, wide?: any }} */
export function strandNodes({ W, T }, u, lines = false) {
	const {
		Fn, uniform, attribute, textureLoad, varying, select, int, ivec2, float, vec2, vec3, mat3, mix, clamp, pow, exp, sin, cos, sqrt, abs, atan, dot, max, min,
		smoothstep, step, log, floor, vec4, texture3D, normalView, fract, cross, length, normalize, positionGeometry, cameraPosition, cameraViewMatrix, instanceIndex, materialColor
	} = T;
	const [form, view, a, b] = [u.hsForm, u.hsView, u.hrA, u.hrB].map((x) => uniform(x.value));
	const cut = uniform(u.hsCut.value);
	const wet = uniform(0).onRenderUpdate(() => u.hsWet.value);
	const split = uniform(0).onRenderUpdate(() => u.hsSplit.value); // hairShader.js hsSplit
	const drenched = uniform(0).onRenderUpdate(() => u.hsSoaked.value); // hairShader.js hsSoaked
	/** what only long hair has: nothing in the program of a head that is `plainHair` (below) @param {any} n */
	const ofLong = (n) => Fn((/** @type {any} */ builder) => (plainHair(builder) ? float(0) : n))();
	const heavy = ofLong(uniform(0).onRenderUpdate(() => u.hsClump?.value ?? 0)); // hairShader.js hsClump
	const deep = uniform(0).onRenderUpdate(() => CURL_DEPTH * Math.min(1, Math.max(0, (u.hsForm.value.z / u.hsTall.value - 0.02) / 0.02)) * (1 - u.hsWet.value)); // curls: how deep the gaps between them are
	const dark = clamp(deep.sub(1).mul(2), 0, 1); // darker gaps yet
	const rich = min(1, deep.mul(1.4)); // and how little of the white sky lies on them
	const [glint, damp] = [u.hsGlint, u.hsDamp].map((x) => uniform(0).onRenderUpdate(() => x.value));
	const light1 = uniform(0).onRenderUpdate(() => u.hsPale.value); // hairShader.js hsPale
	const band = uniform(0).onRenderUpdate(() => u.hsBand.value);
	const thread = uniform(0).onRenderUpdate(() => u.hsThread.value);
	const tall = uniform(1).onRenderUpdate(() => u.hsTall.value);
	const leaving = uniform(1).onRenderUpdate(() => u.hsLeaving.value); // how wide the ribbons still are under lines that come in (hairLines.js ribbonsUnder)
	const hangs = ofLong(uniform(0).onRenderUpdate(() => u.hsFalls?.value ?? 0)); // hairShader.js hsFalls
	const [root4, out, lock4, guide4, blend, rand] = [['aRoot', 'vec4'], ['aOut', 'vec3'], ['aLock', 'vec4'], ['aGuide', 'vec4'], ['aBlend', 'vec3'], ['aRand', 'vec4']].map(([n, t]) => attribute(n, t));
	const [root, less, lock, follows, guide] = [root4.xyz, root4.w, lock4.xyz, lock4.w, guide4.xyz]; // place, how far it falls short of its lock's length, way to its middle, how well it follows
	const across = positionGeometry.x;
	const t = pow(positionGeometry.y.div(view.y), cut.z);
	const last = int(view.y.add(0.5));
	const k = int(positionGeometry.y.add(0.5));
	const row = (/** @type {any} */ g) => int(g.add(0.5));
	const cell = (/** @type {any} */ x, /** @type {any} */ y) => textureLoad(u.hsTex.value, ivec2(x, y)).xyz;
	/** all that the shapes change in brightness (hairShader.js hsShapeShade) @param {any} firm */
	const shapeShade = (firm) => mix(1, mix(0.22, 1.15, smoothstep(0, 0.65, t)), firm);
	/** guides that part share no hair @param {any} g */
	const together = (g, /** @type {any} */ wider = 1) => {
		const near = row(guide.x);
		const size = length(cell(int(1), near).sub(cell(int(0), near))).mul(pow(view.y, cut.z));
		const side = (/** @type {any} */ r) => textureLoad(u.hsTex.value, ivec2(last.add(2), r)).w; // (hsSide)
		return float(1).sub(smoothstep(float(1.4).mul(wider), float(2.4).mul(wider), length(cell(last, g).sub(cell(last, near))).div(length(cell(int(0), g).sub(cell(int(0), near))).add(size.mul(0.06))))).mul(float(1).sub(smoothstep(0, 0.5, side(g).mul(side(near)).negate())));
	};

	// (their fourth numbers are the colour by hand, `hand` below: a value of its own was one more than the smallest card takes)
	const [tangent4, outward4] = ['vHairT', 'vHairN'].map((name) => varying(vec4(0, 1, 0, 0), name));
	const [tangent, outward] = [tangent4.xyz, outward4.xyz];
	// Single numbers go four to one value: a scene with motion blur and shadows adds values of its own, and WebGPU hands on 16, for dots 15.
	// How deep under the coat, where across its lock, how much of its line it takes, how much of it is the skin under it
	const singles = varying(vec4(1, 0, 1, 0), 'vHairD');
	const [under, aside1, long, fade] = [singles.x, singles.y, singles.z, singles.w];
	// (aside1: where a hair lies across its lock as hairShader.js hsX, long: its hsLong)
	// half its lock in pixels (hsLockPx); over 1: it carries its lock's line of shine (hsCarry); across the hair itself, -1..1. 
	const ofLine = varying(vec3(1, 1, 0), 'vHairLine');
	const [lockPx, carries, edgeOf] = [ofLine.x, ofLine.y, ofLine.z];
	// width in pixels, how far along the hair, and for a line its true width in metres
	const sizes = varying(vec4(0), 'vHairW');
	const [wide, along] = [sizes.x, sizes.y];
	const both = lines ? vec2(sizes.x, sizes.z) : null;
	const skin = uniform(u.hsSkin.value);
	// ---- hairs in the way (hairShader.js hsCounted, hsHits)
	const [skullAt, skullTurn, skullWide] = [u.hsSkullAt, u.hsSkullTurn, u.hsSkullWide].map((x) => uniform(x.value)); // where the head is
	const uneven = uniform(0).onRenderUpdate(() => u.hsUneven.value);
	const curls = uniform(0).onRenderUpdate(() => u.hsCurls.value);
	const [countAt, countTurn, round] = [u.hsCountAt, u.hsCountTurn, u.hsRound].map((x) => uniform(x.value));
	const edgeZ = 1 / u.hsCount.value.image.depth;
	const [countAtB, goes] = u.hsGoes ? [uniform(u.hsCountAtB.value), uniform(1).onRenderUpdate(() => u.hsGoes.value)] : [null, null];
	const litAt = goes ? uniform(u.hsLitAt.value) : null;
	/** the count at a place, both halves; a strong PC has two, each in its own box, and the hair goes from one to the other (hairShader.js hsCounted) @param {any} from */
	const readCount = (from) => {
		/** @param {any} at @param {any} grid */
		const both = (at, grid) => {
			const q = at.mul(from).xyz.toVar();
			q.z.assign(clamp(q.z.mul(0.5), edgeZ * 0.5, 0.5 - edgeZ * 0.5));
			return [texture3D(grid, q).level(0), texture3D(grid, q.add(vec3(0, 0, 0.5))).level(0)];
		};
		const one = both(countAt, u.hsCount.value);
		if (!goes) return one;
		const lit = texture3D(u.hsLit.value, litAt.mul(from).xyz).level(0).toVar();
		return both(countAtB, u.hsCountB.value).map((b, i) => vec4(mix(b, one[i], goes).xyz, i ? lit.y : lit.x));
	};
	const [waysUp, waysDown] = ['vHairUp', 'vHairDown'].map((name) => varying(vec4(0), name));
	const [ahead, upward, face, below] = [u.hsAhead, u.hsUpward, u.hsFace, u.hsBelow].map((x) => uniform(x.value));
	const lights = u.hsLight.value.map((/** @type {any} */ v) => uniform(v));
	const place4 = varying(vec4(0), 'vHairP'), place = place4.xyz;
	// colours by hand (hairMapShader.js): worked out where a hair's root is, a corner at a time
	// Only in the programs of heads that have some (byHand below): asked by a number, every head paid for it
	const hand = vec4(tangent4.w, outward4.w, sizes.w, place4.w);
	const [handAt, handOf] = [u.hsMapAt, u.hsMapOf].map((x) => uniform(x.value));
	const ownColor = Fn((/** @type {any} */ builder) => vec4(byHand(builder) ? materialColor.rgb.mul(float(1).sub(hand.w)).add(hand.xyz) : materialColor.rgb, 1))();
	/** hairs from here toward a direction in the eye's space @param {any} d */
	const turned = (d) => countTurn.mul(vec4(d, 0).mul(cameraViewMatrix).xyz).toVar();
	/** @param {any} g */
	const mixed = (g) => dot(g.mul(g), mix(waysDown.xyz, waysUp.xyz, step(0, g)));
	/** @param {any} n */
	const owned = (n) => n.mul(float(1).sub(wet.mul(b.z).mul(0.55))).add(clamp(float(0.75).sub(under), 0, 1).mul(mix(mix(3, 7, through().g), 2, wet.mul(b.z)))).mul(float(1).sub(fade));
	/** toward a light: hsToward @param {any} d */
	const towardAll = (d) => {
		const g = turned(d);
		const near = lights.map((/** @type {any} */ l) => l.w.mul(smoothstep(0.9, 0.98, dot(g, l.xyz))));
		return mix(mix(mixed(g), waysDown.w, near[1]), waysUp.w, near[0]);
	};
	/** @param {any} d */
	const toward = (d) => owned(towardAll(d));
	/** the short fine hairs of a hairline and a parting (hairShader.js `fine`) */
	const fine = blend.z.lessThan(-0.5);
	const edge = select(fine, 0, min(1, blend.z));
	const atLine = max(0, blend.z.sub(1)); // how near a parting

	const first = fine.not().and(dot(lock, lock).lessThan(1e-12)).and(wet.greaterThan(0.3)); // the hair in the middle of its lock (hairShader.js `carry`)
	const loose = rand.x.greaterThan(0.94).and(first.not());
	const bed = rand.w.lessThan(0.3).and(edge.greaterThan(0.85)).and(first.not());
	const positionNode = Fn((/** @type {any} */ builder) => {
		const bedWay = select(rand.w.lessThan(0.3).and(blend.z.greaterThan(0.85)), 1.6, 1).toVar(); // the bed reaches further
		const share = select(fine, vec2(0), blend.xy.mul(vec2(together(row(guide.y), bedWay), together(row(guide.z), bedWay)))).toVar();
		const at = (/** @type {any} */ i) => cell(i, row(guide.x)).mul(float(1).sub(share.x).sub(share.y)).add(cell(i, row(guide.y)).mul(share.x)).add(cell(i, row(guide.z)).mul(share.y));
		const springs = textureLoad(u.hsTex.value, ivec2(last.add(3), row(guide.x))).toVar(); // (and how far its curls are drawn out)
		const M = mat3(cell(last.add(1), row(guide.x)), cell(last.add(2), row(guide.x)), springs.xyz);
		const start = at(int(0)).toVar();
		const off = cell(int(0), row(guide.x)).add(M.mul(root)).sub(start).toVar();
		const up = normalize(M.mul(out)).toVar();
		const reach = length(at(int(1)).sub(start)).mul(pow(view.y, cut.z)).toVar();
		// as long as a soaked lock lies on the skull it stays broad and flat (hairShader.js `snug`)
		const swept = u.hsNape.value > 0 ? wet : float(0); // hairShader.js: a soaked cut that is combed back
		const front = swept.mul(float(1).sub(smoothstep(0.6, 1, less))).toVar();
		const hem = select(fine, 0, front.mul(float(1).sub(smoothstep(0.7, 1, edge)))).toVar(); // hairShader.js: the hairs of a forehead run into their lock
		const joins = select(thread.lessThan(1.5), wet.mul(float(1).sub(glint)).mul(smoothstep(0.55, 0.85, reach.div(tall))), 0).toVar(); // the long hairs at a temple
		const thinned = mix(smoothstep(0.25, 1, edge), 1, max(joins, max(smoothstep(0.85, 0.95, view.w).mul(smoothstep(0.1, 0.6, wet)).mul(0.85), front).mul(step(0.05, edge)))).toVar(); // hairShader.js
		const snug = wet.mul(float(1).sub(drenched.sub(split).add(heavy).mul(0.6))).mul(smoothstep(0.45, 0.8, reach.div(tall))).mul(float(1).sub(smoothstep(guide4.w.mul(0.6).add(0.2), guide4.w.mul(0.75).add(0.5), t.mul(reach).div(tall)))).mul(float(1).sub(curls)).toVar();
		const held = wet.mul(smoothstep(0.45, 0.8, reach.div(tall))).mul(float(1).sub(smoothstep(guide4.w.mul(0.6).mul(float(1).sub(split.mul(0.7))).add(0.2), guide4.w.mul(0.75).mul(float(1).sub(split.mul(0.7))).add(0.5), t.mul(reach).div(tall)))).toVar(); // hairShader.js
		const gather = select(bed, select(thread.greaterThan(2.5), 0.3, max(guide4.w, split)), 1).mul(float(1).sub(snug.mul(0.9))).mul(thinned).toVar(); // hairShader.js hsGather
		// near its root a hair turns its guides' way with the scalp (hairShader.js hsWay)
		const outAt = (/** @type {any} */ g) => vec3(...[0, 1, 2].map((i) => textureLoad(u.hsTex.value, ivec2(int(i), row(g))).w));
		const axis = cross(normalize(outAt(guide.x).mul(float(1).sub(share.x).sub(share.y)).add(outAt(guide.y).mul(share.x)).add(outAt(guide.z).mul(share.y))), up).toVar();
		const nearBy = min(length(off), tall.mul(0.175)).add(1e-5).toVar();
		const wayTo = (/** @type {any} */ i) => {
			const v = at(i).sub(start).toVar();
			const c = cross(axis, v).toVar();
			return v.add(c.add(cross(axis, c).mul(0.5)).mul(float(1).sub(smoothstep(1, 8, length(v).div(nearBy)))));
		};
		// which way is sideways, one for the whole hair (hairShader.js `aside`)
		const whole = normalize(at(last).sub(start).add(up.mul(1e-6))).toVar();
		const belly = at(last.div(int(2))).sub(start).toVar();
		belly.subAssign(whole.mul(dot(belly, whole)));
		const aside = normalize(cross(whole, up.add(belly.mul(float(2).div(length(belly).add(reach.mul(0.03))))).add(vec3(1e-4, 2e-4, 0)))).toVar();
		const crops = select(thread.greaterThan(2.5), wet, 0).toVar(); // a soaked crop's stubble is drawn finer, dry it is as it was
		const sleek = select(thread.greaterThan(2.5), float(1).sub(wet).mul(select(fine, max(min(1, less.mul(8)), smoothstep(0.35, 0.6, dot(normalize(start.sub(round.xyz)), face)).mul(-0.85).add(0.85)), min(1, less.mul(2)))), 0).toVar(); // hairShader.js: a dry crop's back lies on the skull
		const spike = smoothstep(0.85, 0.95, view.w).toVar();
		const fallen = spike.mul(smoothstep(0.1, 0.6, wet)).toVar(); // soaked, a spike is a lock like any other (hairShader.js)
		const firm = spike.sub(fallen).toVar();
		const soak = wet.mul(float(1).sub(firm));
		const own = fract(guide.x.mul(0.618).add(0.31));
		const point = soak.mul(mix(mix(0.5, 1, own), 1, max(fallen, drenched.mul(0.8)))).mul(mix(0.2, 1, gather)).toVar();
		const bent = t.mul(t).mul(0.25).add(0.3).add(fallen.mul(t.mul(0.45).add(0.2)));
		share.mulAssign(float(1).sub(mix(point.mul(smoothstep(0.15, 0.85, t)), smoothstep(0, 0.6, t), hem.mul(0.95))));
		// a clipped hair goes straight to where it ends (hairShader.js `stubble`)
		const whole1 = wayTo(last).toVar();
		whole1.subAssign(up.mul(max(0, dot(whole1, up))).mul(0.55).mul(sleek)); // hairShader.js
		const stubble = float(1).sub(smoothstep(0.09, 0.17, length(whole1).div(tall))).toVar();
		const T1 = normalize(mix(wayTo(min(k.add(1), last)).sub(wayTo(max(k.sub(1), int(0)))), whole1.mul(0.1), stubble).add(up.mul(1e-6))).toVar();
		// beside its guide, in the same layer (hairShader.js)
		const way0 = mix(wayTo(k), whole1.add(up.mul(length(whole1)).mul(sleek.mul(-0.08).add(0.18)).mul(float(1).sub(wet.mul(select(thread.greaterThan(2.5), 0.75, 0.6))))).mul(t), stubble).toVar();
		const gone = t.mul(reach).toVar();
		const beside = (/** @type {any} */ v) => mix(v, aside.mul(dot(v, aside)), smoothstep(0, length(v).mul(6).add(reach.mul(0.15)).add(1e-5), gone).mul(0.85));
		off.assign(beside(off));
		const toLock = beside(M.mul(lock)).toVar();
		const pull = mix(view.w.mul(smoothstep(0, mix(0.7, 1, firm), t)).mul(follows).mul(select(loose, 0.15, select(bed, 0.12, 1))), smoothstep(0, 0.3, t).mul(t.mul(0.45).add(0.55)).mul(mix(thinned.mul(0.35), mix(follows.mul(0.6).add(0.4), 1, max(max(fallen, drenched).mul(0.7), curls.mul(smoothstep(0.15, 0.6, t)))), gather)), soak).mul(mix(1, min(1, reach.mul(bent).div(max(length(M.mul(lock)), 1e-5))), soak)).toVar();
		const high = select(bed, 0.05, select(loose, rand.y.mul(0.7).add(0.5), rand.y.mul(0.6).add(rand.w.mul(0.3)).add(0.12))).toVar();
		const puff = form.y.mul(float(1).sub(sleek.mul(0.7))).mul(float(1).sub(wet.mul(0.93))).mul(select(bed.or(loose), high, high.mul(0.35).add(0.4))).mul(smoothstep(0.03, 0.05, form.z.div(tall)).mul(0.35).add(1));
		/** short soaked hair cannot reach the middle of its lock @param {any} v */
		const within = (v) => min(1, reach.mul(0.3).div(max(length(v), 1e-5)));
		pull.mulAssign(float(1).sub(stubble.mul(0.7)));
		pull.mulAssign(float(1).sub(float(1).sub(wet).mul(float(1).sub(firm)).mul(float(1).sub(smoothstep(0.3, 0.65, reach.div(tall)))).mul(0.4)));
		pull.mulAssign(float(1).sub(smoothstep(0.7, 1, t).mul(0.45).mul(float(1).sub(wet)).mul(float(1).sub(firm)))); // dry, a lock opens again at its end
		const long1 = smoothstep(0.3, 0.65, reach.div(tall)).toVar();
		const veil = select(bed, soak.mul(long1).mul(float(1).sub(smoothstep(0.55, 1, t).mul(0.7))), 0).toVar(); // hairShader.js: soaked and long, the bed is a curtain behind the locks
		pull.mulAssign(float(1).sub(veil.mul(0.9)));
		const drawn = float(1).sub(soak.mul(drenched.mul(0.3).add(0.3)).mul(float(1).sub(snug)).mul(smoothstep(0.05, 0.4, t)).add(point.mul(mix(0.68, 0.95, fallen)).mul(t).mul(t)).mul(min(1, reach.mul(bent).div(max(length(off), 1e-5)))));
		// short soaked hair is drawn in once, or it comes out on the other side of its lock (hairShader.js `bundle`)
		const bundle = max(fallen, soak.mul(float(1).sub(smoothstep(0.3, 0.7, reach.div(tall))))).mul(thinned);
		const apart = off.toVar();
		off.mulAssign(mix(drawn, max(pull.add(float(1).sub(pull).mul(float(1).sub(smoothstep(0, 1, t)))), float(1).sub(reach.mul(bent).div(max(length(off), 1e-5)))), bundle));
		off.assign(mix(off, apart, veil));
		const p = start.add(way0).add(off).add(toLock.mul(pull)).add(up.mul(puff).mul(float(1).sub(exp(t.mul(-5)))).mul(float(1).sub(t.mul(0.35)))).toVar();
		// no two spikes stand alike
		p.addAssign(M.mul(vec3(sin(rand.y.mul(91)), sin(rand.y.mul(57)).mul(0.4), cos(rand.y.mul(91)))).div(max(length(cell(last.add(1), row(guide.x))), 1e-5)).mul(reach).mul(0.36).mul(t).mul(t.mul(0.6).add(0.55)).mul(firm));
		// each is a few smaller ones (hairShader.js `third`)
		const third = floor(rand.z.mul(3)).toVar();
		const turn3 = third.mul(2.0944).add(rand.y.mul(40)).toVar();
		const over3 = cross(T1, aside).toVar();
		p.addAssign(aside.mul(cos(turn3)).add(over3.mul(sin(turn3))).mul(0.085).add(aside.mul(rand.x.sub(0.5)).add(over3.mul(fract(rand.z.mul(3)).sub(0.5))).mul(0.07)).mul(reach).mul(t).mul(firm));
		// neighbouring guides run into one lock (hairShader.js, `lead`)
		const lead = textureLoad(u.hsTex.value, ivec2(last.add(1), row(guide.x))).w.toVar();
		const swing = fract(lead.mul(0.618).add(0.31));
		const join = soak.mul(together(row(lead), split.mul(2).add(1))).mul(smoothstep(float(0.35).sub(split.mul(0.1)).sub(heavy.mul(0.12)), float(1).sub(split.mul(0.3)).sub(heavy.mul(0.05)), t)).mul(mix(0.15, split.mul(0.15).add(0.85), max(gather, split.mul(float(1).sub(held))))).mul(max(edge, split.mul(0.9))).mul(float(1).sub(max(mix(snug, held, split), fallen.mul(0.5)).mul(0.9))).toVar();
		const over = cell(k, row(lead)).sub(cell(k, row(guide.x))).toVar();
		// soaked through, a bob turns round the head to its leader, never straight across (hairShader.js `round1`)
		const mine = cell(last, row(guide.x)).xz.sub(round.xz).toVar();
		const theirs = cell(last, row(lead)).xz.sub(round.xz).toVar();
		const turnTo = (/** @type {any} */ a, /** @type {any} */ b) => clamp(atan(a.x.mul(b.y).sub(a.y.mul(b.x)), dot(a, b)), -0.5, 0.5); // (hsTurnTo)
		const round1 = turnTo(mine, theirs).mul(split).toVar();
		const own1 = turnTo(p.xz.sub(round.xz).toVar(), cell(k, row(guide.x)).xz.sub(round.xz).toVar());
		const bend1 = round1.add(own1.mul(split).mul(0.9)).mul(join).mul(float(1).sub(heavy.mul(veil))).mul(float(1).sub(heavy.mul(0.35))).toVar();
		const [cosTurn, sinTurn] = [cos(bend1).toVar(), sin(bend1).toVar()];
		over.mulAssign(float(1).sub(split));
		join.mulAssign(float(1).sub(veil));
		join.mulAssign(min(1, reach.mul(select(thread.greaterThan(2.5), mix(0.3, 0.15, wet), mix(0.3, 0.6, fallen).add(swept.mul(0.3)))).div(max(length(over), 1e-5))));
		p.addAssign(over.mul(join).add(up.mul(length(over)).mul(0.3).mul(join).mul(float(1).sub(smoothstep(0.45, 0.8, t).mul(0.9)))));
		const at0 = p.xz.sub(round.xz).toVar();
		const at1 = vec2(cosTurn.mul(at0.x).sub(sinTurn.mul(at0.y)), sinTurn.mul(at0.x).add(cosTurn.mul(at0.y))).toVar();
		p.assign(vec3(round.x.add(at1.x), p.y, round.z.add(at1.y)));
		const joined = smoothstep(0.1, 0.5, join).toVar();
		T1.assign(normalize(mix(T1, normalize(cell(min(k.add(1), last), row(lead)).sub(cell(max(k.sub(1), int(0)), row(lead))).add(up.mul(1e-6))), join.mul(float(1).sub(split))))); // the way of the lock it is in now
		const sway = round1.mul(soak).mul(2).mul(smoothstep(0.25, 0.45, t)).mul(float(1).sub(smoothstep(0.5, 0.7, t))).div(max(reach, 1e-5)).toVar();
		T1.assign(normalize(vec3(cosTurn.mul(T1.x).sub(sinTurn.mul(T1.z)).sub(at1.y.mul(sway)), T1.y, sinTurn.mul(T1.x).add(cosTurn.mul(T1.z)).add(at1.x.mul(sway)))));
		const far1 = p.sub(round.xyz).toVar(); // hairShader.js
		p.subAssign(far1.sub(T1.mul(dot(far1, T1))).mul(split.mul(0.12)).mul(float(1).sub(heavy.mul(0.5))).mul(smoothstep(0.45, 0.9, t)));
		const depth1 = normalize(vec3(far1.x, 0, far1.z).add(vec3(1e-6))).mul(tall).mul(heavy).toVar(); // hairShader.js: one clump lies over the next, the lowest hairs behind them
		p.addAssign(depth1.mul(fract(lead.mul(0.7549).add(0.17)).sub(0.5).mul(0.1).mul(joined).mul(smoothstep(0.35, 0.8, t)).sub(veil.mul(0.03).mul(smoothstep(0.3, 0.6, t)))));
		const sideways = dot(p.sub(cell(k, row(lead))), aside).toVar(); // hairShader.js `beside`
		const between = length(over).add(abs(round1).mul(length(at1))).mul(float(1).sub(join)).toVar();
		p.addAssign(aside.mul(reach).mul(soak).mul(float(1).sub(fallen.mul(0.8))).mul(swing.sub(0.5).mul(0.07).mul(t).mul(t).add(sin(swing.mul(40).add(t.mul(7))).mul(0.02).mul(t))));
		const radius = select(fine, 0, form.z.mul(float(1).sub(wet.mul(0.55))).mul(rand.y.mul(0.6).add(0.7)).mul(select(loose, wet.mul(0.4).add(0.6), 1)).mul(cut.w.mul(smoothstep(0.1, 0.9, t)).mul(float(1).sub(wet.mul(0.4))).add(1)).mul(float(1).sub(springs.w.mul(3.5)))).toVar();
		const turns = form.w.mul(min(cut.w, 1).mul(0.5).mul(fract(rand.y.mul(7.13)).sub(0.6)).add(1)).mul(uneven.mul(fract(rand.y.mul(11.37).add(0.31)).sub(0.5)).add(1)).toVar(); // (hairShader.js hsOwnTurns)
		const way = M.mul(lock).toVar();
		way.subAssign(up.mul(dot(way, up)).mul(select(less.greaterThan(0), 0.8, 0.5)).mul(wet));
		way.assign(mix(way, normalize(cell(min(int(2), last), row(guide.x)).sub(cell(int(0), row(guide.x))).add(up.mul(1e-6))).mul(length(way)), swept.mul(min(1, less.mul(2))).mul(select(thread.greaterThan(2.5), 0.85, 0.55))));
		const run = M.mul(upward).negate().toVar();
		run.assign(normalize(run.sub(up.mul(dot(run, up))).add(T1.mul(1e-6))));
		way.assign(mix(way, normalize(mix(normalize(way.sub(up.mul(dot(way, up))).add(run.mul(1e-6))), run, 0.72).add(up.mul(0.12))).mul(length(way)).mul(guide4.w.mul(-0.3).add(1.35)), sleek));
		way.mulAssign(swept.mul(min(1, less.mul(2))).mul(mix(1.1, 4, fallen)).add(1)); // hairShader.js
		const bend = normalize(cell(min(int(2), last), row(guide.x)).sub(cell(int(0), row(guide.x))).add(up.mul(1e-6))).mul(0.6).sub(up.mul(0.3)).toVar();
		bend.assign(mix(bend, run.mul(0.25).sub(up.mul(0.12)), sleek).mul(length(way)));
		const beside1 = M.mul(root).toVar();
		beside1.assign(beside1.sub(up.mul(dot(beside1, up))));
		bend.subAssign(beside1.mul(swept).mul(min(1, less.mul(2))).mul(min(0.5, length(way).mul(0.5).div(max(length(beside1), 1e-5))))); // a few of them share a point
		p.assign(select(fine, cell(int(0), row(guide.x)).add(M.mul(root)).add(run.mul(tall).mul(sleek).mul(guide4.w.mul(rand.z).mul(rand.x).mul(1.86).sub(float(1).sub(smoothstep(0, 0.35, guide4.w)).mul(rand.y)).mul(0.07))).add(way.mul(t)).add(bend.mul(t).mul(t)), p));
		// hairShader.js: the top of a dry crop eases onto the skull over its clipped back
		const back1 = select(fine.or(thread.lessThan(2.5)), 0, float(1).sub(wet).mul(float(1).sub(smoothstep(0.1, 0.5, dot(normalize(start.sub(round.xyz)), face))))).toVar();
		const off1 = p.sub(round.xyz).toVar();
		p.subAssign(normalize(off1.sub(below.xyz.mul(dot(off1, below.xyz)).mul(tall).mul(tall)).add(up.mul(1e-6))).mul(tall).mul(0.022).mul(high.mul(0.7).add(0.3)).mul(back1).mul(smoothstep(0.26, 0.5, dot(below.xyz, p).add(below.w))).mul(smoothstep(0, 0.5, t)));
		T1.assign(select(fine, normalize(way.add(bend.mul(t).mul(2)).add(up.mul(1e-6))), T1));
		const s1 = normalize(aside.sub(T1.mul(dot(aside, T1))).add(vec3(1e-6))).toVar();
		const s2 = cross(T1, s1).toVar();
		const seed = rand.y.mul(wet.mul(-3.8).add(6.2832)).add(select(loose, rand.x.mul(40).sub(wet.mul(6.2832).mul(fract(rand.x.mul(6.3662).add(0.5)).sub(0.5))), rand.x.sub(0.5).mul(wet.mul(-0.5).add(0.7)))).toVar();
		const late = max(0, t.mul(2).sub(1)).toVar(), slow = float(1).sub(wet.mul(0.8).mul(late)).toVar(); // (hairShader.js)
		const turn = t.sub(wet.mul(0.2).mul(late).mul(late)).mul(turns).mul(6.2832).add(seed).toVar();
		// flat on the head, open where it leaves it, and never into it (hairShader.js hsOff, hsOpen, hsOver)
		const inSkull = skullAt.mul(vec4(p, 1)).xyz.toVar();
		const inSkull1 = clamp(inSkull, 0, 1).toVar();
		const skull = texture3D(u.hsSkull.value, inSkull1).level(0).toVar();
		const outOf = skullTurn.mul(normalize(skull.xyz.add(vec3(1e-6)))).toVar();
		const outSize = length(outOf).toVar();
		const outWay = outOf.div(outSize).toVar();
		const offSkin = skull.w.add(length(inSkull.sub(inSkull1).mul(skullWide.xyz))).div(outSize).toVar();
		const open = mix(1, mix(0.3, 1, smoothstep(0, 1, offSkin.sub(tall.mul(0.006)).div(max(min(radius.mul(1.2), tall.mul(0.05)), 1e-6)))), skullWide.w).toVar();
		open.mulAssign(float(1).sub(wet.mul(curls).mul(0.7).mul(float(1).sub(open)))); // (hairShader.js: water presses it flat on the head)
		const setIn = smoothstep(0, wet.mul(curls).mul(0.15).add(0.3), t).toVar();
		const grow = setIn.mul(radius).toVar();
		const linger = select(fine, 0, wet.mul(0.6).mul(setIn)).toVar(); // (hairShader.js)
		const seen = cross(T1, cameraPosition.sub(p)).toVar(), seenBy = max(length(seen), 1e-6).toVar();
		const seenA = dot(s1, seen).div(seenBy).toVar(), seenB = dot(s2, seen).div(seenBy).toVar();
		const seenCos = cos(turn).mul(seenA).add(sin(turn).mul(seenB)).toVar(), seenSin = sin(turn).mul(seenA).sub(cos(turn).mul(seenB)).toVar();
		const lies = (/** @type {any} */ wave) => { const out1 = outWay.mul(dot(wave, outWay)).toVar(); return select(open.greaterThanEqual(1), wave, wave.sub(out1).mul(mix(wet.mul(0.6).add(1), 1, open)).add(out1.mul(open))); }; // (hairShader.js hsLies)
		const swung = lies(s1.mul(cos(turn).sub(cos(seed))).add(s2.mul(sin(turn).sub(sin(seed)))).mul(grow).toVar()).add(T1.mul(reach).mul(linger).mul(select(turns.greaterThan(1e-3), seenCos.mul(seenSin).mul(2).div(max(turns, 1e-3).mul(12.5664)), 0))).toVar();
		const into = clamp(offSkin, tall.mul(0.003), tall.mul(high.mul(0.014).add(0.006))).sub(offSkin).sub(dot(swung, outWay)).toVar();
		const soft = min(grow.mul(open).mul(0.3), tall.mul(0.012)).toVar();
		const slid = select(fine.or(thread.greaterThanEqual(1.5)).or(skullWide.w.lessThanEqual(0)), float(0), into.add(sqrt(into.mul(into).add(soft.mul(soft)))).mul(0.5).mul(skullWide.w).mul(smoothstep(0, 0.08, t))).toVar();
		p.addAssign(swung.add(outWay.mul(slid)));
		// a few leave the curls toward their tips. They show only round the outline: across the front of a curl they were scratches
		const stray = select(rand.x.greaterThan(0.9).and(first.not()).and(fine.not()), min(deep, 1), float(0)).toVar();
		p.addAssign(normalize(p.sub(round.xyz).add(vec3(1e-6))).add(s1.mul(sin(rand.y.mul(40).add(t.mul(3.5))).mul(0.4))).mul(stray).mul(rand.w.mul(rand.w)).mul(smoothstep(0.3, 1, t)).mul(tall).mul(0.13));
		// the side of a curl that turns in to the head lies in the shade of the rest of it
		const inward = select(fine.or(loose).or(stray.greaterThan(0)), float(0), dot(s1.mul(cos(turn)).add(s2.mul(sin(turn))), normalize(p.sub(round.xyz).add(vec3(1e-6)))).mul(-0.5).add(0.5)).mul(smoothstep(0.1, 0.4, t)).toVar();
		T1.assign(normalize(T1.mul(reach).mul(linger.mul(seenCos.mul(seenCos).sub(seenSin.mul(seenSin))).add(1)).add(lies(s2.mul(cos(turn)).sub(s1.mul(sin(turn))).mul(grow).mul(turns).mul(slow).mul(6.2832).toVar()))));
		T1.assign(select(slid.greaterThan(0), normalize(T1.sub(outWay.mul(min(0, dot(T1, outWay))).mul(smoothstep(0, tall.mul(0.012), slid)))), T1));
		// soaked, the lock's one line of shine lies on this hair, a little nearer to the eye (hairShader.js `carry`)
		const carry = select(first, smoothstep(0.3, 0.7, soak), float(0)).toVar();
		const half1 = float(u.hsLockWide.value).mul(length(cell(last.add(1), row(guide.x)))).mul(max(0.3, float(1).sub(pull))).toVar();
		const eye1 = normalize(cameraPosition.sub(p)).toVar();
		const away1 = normalize(p.sub(round.xyz).add(vec3(1e-6))).toVar();
		const flat1 = away1.sub(T1.mul(dot(away1, T1))).toVar();
		const curly = smoothstep(0.1, 0.5, radius.mul(turns).mul(6.2832).div(max(reach, 1e-5))).toVar();
		const steady = smoothstep(0.15, 0.5, length(flat1)).mul(float(1).sub(curly.mul(0.85)));
		const out1 = normalize(flat1.add(vec3(1e-6))).toVar();
		const across1 = cross(T1, out1).toVar();
		const h1 = normalize(normalize(vec3(0, 1, 0).add(away1.mul(0.9))).add(eye1)).toVar();
		const carryAt = dot(normalize(h1.sub(T1.mul(dot(h1, T1))).add(out1.mul(1e-4))), across1).toVar();
		carryAt.divAssign(sqrt(carryAt.mul(carryAt).mul(2).add(1)));
		p.addAssign(away1.mul(curly).mul(radius).mul(0.7).mul(carry).mul(smoothstep(0, 0.3, t)));
		p.addAssign(across1.mul(carryAt).mul(steady).mul(half1).add(eye1.mul(half1.add(float(tall).mul(0.004)))).mul(carry).mul(smoothstep(0, 0.2, t)));
		const toEye = cameraPosition.sub(p).toVar();
		const far = select(view.x.lessThan(0), 1, max(length(toEye), 1e-3)).toVar(), scale = abs(view.x); // under 0: its shadow, the same at every distance
		const side = normalize(cross(T1, toEye).add(vec3(1e-7)));
		const px = form.x.mul(scale).div(far).toVar();
		const keep = clamp(px.div(lines ? THIN : 1.1), 0.06, 1).toVar();
		const stay = select(keep.greaterThanEqual(1), float(1), float(1).sub(smoothstep(keep.mul(0.75), keep, select(float(instanceIndex).lessThan(view.z.mul(0.6).add(u.hsNape.value)), float(instanceIndex).div(view.z.add(u.hsNape.value / 0.6)), float(instanceIndex).sub(u.hsNape.value).div(view.z)))));
		// longest in the middle of its lock, soaked even more so
		const share1 = float(1).sub(float(1).sub(mix(cut.y, 0.85, fallen)).mul(select(less.lessThan(0.8), less.mul(float(1).sub(carry)), less))).toVar();
		const rim = soak.mul(float(1).sub(smoothstep(0.8, 1, edge))).mul(float(1).sub(smoothstep(0.3, 0.65, reach.div(tall)))).toVar(); // hairShader.js
		const allOfIt = select(fine, 1, rim.mul(-0.55).mul(float(1).sub(hem.mul(0.7))).add(1).mul(share1.mul(share1.sub(1).mul(soak).mul(0.6).add(1)).mul(mix(mix(mix(0.95, 0.68, firm), mix(0.84, 0.9, fallen), soak), 1, rand.y).mul(float(1).sub(third.mul(0.14).mul(firm))).mul(float(1).sub(rand.z.mul(rand.z).mul(rand.z).mul(0.13).mul(float(1).sub(firm))))).mul(select(bed, 0.98, 1))));
		// never under a pixel wide; what it lacks in width it gives up in colour where skin is under it
		const pixel = far.div(scale);
		const clipped = select(fine, 0, smoothstep(0.8, 1.6, less)).toVar(); // hairShader.js
		const shown = mix(t, min(1, t.div(max(allOfIt, 0.05))), clipped).toVar();
		const crown = guide4.w.mul(float(1).sub(wet)).mul(float(1).sub(firm)).mul(float(1).sub(smoothstep(0.3, 0.65, reach.div(tall)))).toVar();
		const ends = select(fine, 1, allOfIt.mul(max(clipped.mul(float(1).sub(firm)).mul(0.45), crown.mul(0.54)).mul(rand.w).mul(rand.w).mul(-1).add(1)).mul(float(1).sub(swept.mul(fract(guide.x.mul(0.7549).add(0.17)).mul(0.7).mul(smoothstep(0.6, 1.2, less)).add(hem.mul(smoothstep(0.006, 0.03, length(M.mul(lock)).div(tall))).mul(0.3)))))).toVar();
		ends.mulAssign(select(fine, 1, float(1).sub(crops.mul(0.5).mul(float(1).sub(guide4.w)).mul(fract(guide.x.mul(0.7549).add(0.17)))))); // hairShader.js: no ledge over the fade
		ends.mulAssign(select(fine.or(bed), 1, float(1).sub(heavy.mul(0.03).mul(fract(lead.mul(0.4142).add(0.23)))))); // hairShader.js: each clump ends at its own height
		ends.assign(select(fine, ends, mix(ends, min(1, ends.mul(rand.z.mul(1.4).add(0.6))), sleek.mul(clipped)))); // nor over a dry one
		along.assign(shown);
		const width = select(fine, form.x.mul(less.mul(0.4).add(0.5)).mul(swept.mul(min(1, less.mul(2))).mul(0.9).add(1)), form.x.div(sqrt(keep)).mul(max(1, float(1.1).div(max(px.div(sqrt(keep)), 1e-3)))).mul(select(bed, mix(deep.min(1).mul(-2.1).add(3), 1.1, max(clipped, wet.mul(float(1).sub(smoothstep(0.3, 0.65, reach.div(tall)))))), mix(0.2, 1, edge).mul(0.6).mul(float(1).sub(stubble.mul(0.35)))))).toVar();
		const thin = clamp(width.div(pixel), 0, 1);
		fade.assign(select(fine, clamp(float(1).sub(thin.mul(float(1).sub(t.mul(0.6)))), t.mul(0.6).add(0.25), 0.95).mul(float(1).sub(smoothstep(0, 0.03, blend.x.add(blend.y.mul(t))))).mul(float(0.75).sub(wet.mul(0.6))).mul(float(1).sub(swept.mul(min(1, less.mul(2))).mul(0.8))), float(1).sub(edge).mul(float(1).sub(smoothstep(0.02, 0.12, t))).mul(max(0.55, float(1).sub(thin))).mul(float(1).sub(wet.mul(0.4)))));
		const speck = clipped.mul(float(1).sub(smoothstep(0.15, 0.9, edge))).mul(float(1).sub(smoothstep(0.5, 1.4, px))).toVar(); // hairShader.js
		fade.assign(select(fine.and(less.lessThanEqual(0)), max(fade, wet.mul(0.95).mul(float(1).sub(smoothstep(0, 0.4, t)))), fade));
		const tone = select(fine.and(view.x.greaterThan(0)), min(1, less.mul(4)).mul(float(1).sub(smoothstep(230, 290, tall.mul(scale).div(far)))), 0); // hairShader.js: the skin has their colour
		const behind = float(1).sub(smoothstep(-0.35, 0.1, dot(normalize(start.sub(round.xyz)), face))); // hairShader.js: at the back a soaked crop keeps its hairs over the fade
		// (the finer ones a computer has more of are for the normal view: as strong as they are drawn here they were a dark tuft under the parting)
		const unlost = select(blend.z.lessThan(-1.5), float(0), float(1)).mul(float(1).sub(smoothstep(rand.z.mul(0.7), rand.z.mul(0.7).add(0.3), speck))).mul(float(1).sub(smoothstep(rand.z.mul(0.75), rand.z.mul(0.75).add(0.25), tone)))
			.mul(select(fine, select(less.lessThanEqual(0).and(rand.z.greaterThan(0.1)), float(1).sub(swept), 1), select(fract(rand.z.mul(7).add(rand.x)).lessThan(hem.mul(0.45)).or(fine.not().and(fract(rand.x.mul(13.7).add(rand.z.mul(5.3))).lessThan(crops.mul(select(bed, 0.6, 0.55)).mul(float(1).sub(behind.mul(max(smoothstep(0.05, 0.35, less), sin(guide4.w.mul(3.14159)).mul(0.6)))))))), 0, 1))).toVar(); // (fewer hairs at a soaked forehead, hairShader.js)
		width.assign(max(width, pixel.mul(select(fine, less.mul(0.4).add(0.8), wet.mul(curls).mul(0.4).add(0.8)))).mul(stay).mul(unlost).mul(select(select(fine, rand.z.greaterThan(glint.mul(0.1)), loose), float(1).sub(smoothstep(0.3, 0.8, wet).mul(select(fine.and(less.lessThanEqual(0)), max(curls, float(1).sub(glint)), curls))), 1))); // (hairShader.js: strays of soaked curls)
		const early = select(fine.or(bed), 0, float(1).sub(firm).mul(float(1).sub(wet)).mul(long1).mul(0.25)); // hairShader.js: dry and long they narrow sooner
		const taper = float(1).sub(smoothstep(ends.mul(float(1).sub(cut.x).sub(early).sub(wet.mul(mix(0.12, 0.35, max(fallen, swept.mul(clipped)))))), ends, t).mul(0.9));
		const rise = smoothstep(0, min(rand.y.mul(0.12).add(0.03), reach.div(tall).mul(0.35)).mul(float(1).sub(max(atLine, clipped).mul(0.75))), t.mul(reach).div(tall)).toVar(); // it comes up thin and dark
		const out1st = smoothstep(0.4, 0.75, dot(normalize(p.sub(round.xyz)), normalize(toEye)).abs()).toVar();
		const slim = float(1).sub(stray.mul(max(out1st, smoothstep(0.55, 1, t).mul(0.55)).mul(smoothstep(0.25, 0.5, t)))).toVar();
		// hairShader.js: the long top of a dry crop runs into its clipped back hair by hair
		const luck1 = pow(fract(rand.x.mul(13.7).add(rand.z.mul(5.3))), 2.5).toVar(), until = max(mix(0.24, 0.7, luck1), dot(below.xyz, start).add(below.w).add(0.03).add(luck1.mul(0.2))).toVar();
		slim.mulAssign(float(1).sub(back1.mul(smoothstep(until.sub(0.07), until, dot(below.xyz, p).add(below.w)))));
		slim.mulAssign(select(fract(rand.x.mul(29.3).add(rand.z.mul(11.9))).lessThan(back1.mul(0.6).mul(smoothstep(0.27, 0.47, dot(below.xyz, start).add(below.w)))), 0, 1)); // fewer and fewer grow there
		let thick = null;
		if (both) {
			// as thin as it is; the skin shows between the lines by itself. Those that left lend the rest their width.
			// An end keeps a third: a ribbon's never gets under a pixel, and with less the hair looked shorter here than in the standard view
			thick = form.x.mul(select(fine, less.mul(mix(0.24, 0.04, crops)).add(0.3).sub(sleek.mul(guide4.w).mul(0.25)).mul(swept.mul(min(1, less.mul(2))).mul(float(1).sub(crops)).mul(0.9).add(1)), select(bed, mix(deep.min(1).mul(-2.1).add(3), 1.1, max(clipped, wet.mul(float(1).sub(smoothstep(0.3, 0.65, reach.div(tall)))))), mix(0.2, 1, edge).mul(0.7).mul(float(1).sub(stubble.mul(mix(0.35, 0.55, crops))))))).div(keep).mul(stay).mul(unlost).mul(mix(1, taper.mul(mix(0.5, 1, rise)).mul(select(fine, 1, mix(1, smoothstep(0, 0.7, rise), float(1).sub(smoothstep(0.8, 1, edge)).mul(float(1).sub(wet.mul(0.7)))))), 0.65)).mul(select(t.greaterThan(ends.add(1e-3)), 0, 1)).toVar();
			// a soaked crop's first row comes out of the skin faint (the ribbons take the skin's colour there): black from the root on, it was broken pieces on the forehead
			thick.mulAssign(float(1).sub(crops.mul(select(fine, 0, float(1).sub(smoothstep(0.6, 1, edge)))).mul(float(1).sub(smoothstep(0.15, 0.6, t))).mul(0.92)));
			fade.assign(0);
		}
		width.mulAssign(max(taper.mul(mix(0.2, 1, rise)), min(1, far.mul(select(fine, 0.9, wet.mul(curls).mul(0.2).add(0.9))).div(max(width.mul(scale), 1e-6)))).mul(select(t.greaterThan(ends.add(1e-3)), 0, 1)));
		width.mulAssign(slim);
		if (thick) thick = thick.mul(slim);
		width.mulAssign(select(fine, 1, mix(1, smoothstep(0, 0.7, rise), float(1).sub(smoothstep(0.8, 1, edge)).mul(float(1).sub(wet.mul(0.7)))))); // at a hairline its first piece is a point
		fade.assign(select(fine, fade, max(fade, float(1).sub(rise).mul(0.4).mul(float(1).sub(smoothstep(0.7, 1, edge))).mul(float(1).sub(wet.mul(0.6)))).mul(rim.mul(-0.7).add(1)))); // in the skin's own colour at a hairline
		fade.assign(select(fine, fade.mul(float(1).sub(less.mul(mix(0.1, float(1).sub(smoothstep(0.9, 1.5, px)).mul(0.85), smoothstep(0.4, 0.8, px))))), max(fade, min(1, speck.mul(2)).mul(0.22))));
		tangent.assign(normalize(T1.sub(up.mul(dot(T1, up)).mul(float(1).sub(smoothstep(0.1, 0.5, t))).mul(float(1).sub(smoothstep(0.6, 0.9, dot(T1, up)))))));
		const broad = select(thread.greaterThan(1.5), 0, float(1).sub(glint)).toVar();
		const line1 = clamp(half1.mul(0.36).mul(broad.mul(1.2).add(1)).mul(scale).div(far).mul(mix(1, 2, heavy)), mix(2.5, 4, heavy), mix(broad.mul(9).add(7), 14, heavy)).mul(mix(0.4, 1, smoothstep(0.15, 0.5, float(reach).div(tall)))).mul(float(1).sub(curly.mul(0.5).mul(float(1).sub(broad)))).mul(float(1).sub(heavy.mul(select(lead.sub(guide.x).abs().greaterThan(0.5), joined, float(0)).mul(0.15).add(0.25)))).mul(mix(1, fract(rand.y.mul(5.31)).mul(0.7).add(0.9), heavy)).mul(float(1).sub(broad.mul(fract(rand.y.mul(23.7)).mul(0.45).add(sin(t.mul(14).add(rand.y.mul(40))).mul(0.15))))).toVar();
		// (hairShader.js: a clump's ribbon runs out where its light does, some only at the tips)
		const tip1 = fract(rand.y.mul(41.3)).toVar(), low1 = step(0.55, tip1).toVar();
		const runs = mix(smoothstep(0.02, 0.35, t).mul(float(1).sub(smoothstep(mix(0.4, 0.2, broad), 0.97, t.div(ends)))), smoothstep(0.02, 0.2, t).mul(float(1).sub(smoothstep(mix(0.3, 0.8, low1), mix(mix(0.5, 0.9, tip1.div(0.55)), 1, low1), t.div(ends)))), heavy).toVar();
		const least = mix(2, 0.4, smoothstep(mix(0.55, 0.85, heavy), mix(0.95, 1, heavy), t.div(ends))).toVar();
		const gain = select(thread.greaterThan(0.5), min(1, line1.mul(runs).div(least)).mul(mix(1.6, 0.75, smoothstep(0.25, 0.7, float(reach).div(tall)))).mul(mix(1, smoothstep(0.15, 0.4, t.div(ends)).mul(0.85), rim)), 1).toVar(); // hairShader.js hsThread
		width.assign(mix(width, select(thread.greaterThan(0.5), max(least, line1.mul(runs)), line1.mul(max(0.08, runs))).mul(pixel).mul(select(t.greaterThan(ends.add(1e-3)), 0, 1)), carry));
		width.mulAssign(float(1).sub(select(fine.or(bed).not().and(lead.sub(guide.x).abs().greaterThan(0.5)), heavy, 0).mul(float(1).sub(joined)).mul(smoothstep(0.3, 0.6, t)).mul(select(first, 0.8, 0.6)))); // hairShader.js: a lock that joined no clump
		const wideNow = float(u.hsLockWide.value).mul(length(cell(last.add(1), row(guide.x)))).toVar();
		if (thick) thick.assign(mix(thick, width.mul(0.42), carry.mul(select(thread.greaterThan(1.5).and(thread.lessThan(2.5)), 0, glint)))); // the line has a width here too: a hair wide it was a scratch
		const byRoot = select(fine, float(0), dot(M.mul(lock), aside).div(wideNow).mul(-0.95));
		const byEdge = dot(side, normalize(cross(T1, p.sub(round.xyz)).add(vec3(1e-6)))).mul(across).mul(width).div(wideNow.mul(max(0.2, float(1).sub(pull))).add(width));
		const byPlace = select(fine, float(0), clamp(sideways.div(wideNow.mul(max(0.3, float(1).sub(pull))).add(between)), -0.95, 0.95));
		aside1.assign(mix(clamp(mix(byRoot, byPlace, select(fine, float(0), joined)).add(byEdge), -0.95, 0.95), carryAt, carry));
		const other = select(lead.sub(guide.x).abs().greaterThan(0.5), joined, float(0)); // it has run into another's lock: that one has its line already
		ofLine.assign(vec3(half1.mul(scale).div(far), select(first, carry.mul(0.98).mul(gain).mul(float(1).sub(other.mul(mix(0.75, 1, heavy)))).mul(select(lead.sub(guide.x).abs().greaterThan(0.5), float(1).sub(heavy.mul(0.5)), float(1))).add(1.02), float(1).sub(smoothstep(0.3, 0.7, soak).mul(0.7))), across.mul(2)));
		long.assign(mix(mix(0.35, 1, smoothstep(0.1, 0.65, reach.div(tall))), 0.85, smoothstep(0.3, 0.7, soak).mul(0.8).mul(float(1).sub(smoothstep(0.3, 0.5, reach.div(tall))))).mul(select(fine, float(-1), float(1)))); // hairShader.js hsLong
		long.assign(mix(long, 1, carry.mul(0.7).mul(smoothstep(5, 16, half1.mul(scale).div(far))))); // short locks have a line too
		// long under 0: a short fine hair, no line (hsLong)
		const w = mix(px.div(sqrt(keep)), width.div(pixel), select(thread.greaterThan(0.5), carry, 0));
		wide.assign(w);
		if (lines) sizes.z.assign(thick);
		outward.assign(normalize(up.mul(1.15).sub(T1.mul(dot(up, T1)).mul(0.6)).sub(normalize(M.mul(lock).add(up.mul(1e-5))).mul(select(fine, 0, max(wet.mul(0.7).mul(smoothstep(0.1, 0.5, t)), firm.mul(0.8).mul(smoothstep(0.1, 0.5, t))).mul(within(M.mul(lock))))))));
		outward.assign(normalize(outward.add(vec3(0, 1, 0).mul(select(fine, 0, hangs)).mul(smoothstep(0.1, 0.35, t)).mul(float(1).sub(smoothstep(0.4, 0.7, t))).mul(rand.y.sub(0.5).mul(0.8).add(0.3)))));
		under.assign(select(fine, less.mul(0.15).add(0.75).sub(wet.mul(0.45)).add(sleek.mul(float(1).sub(smoothstep(0.1, 0.8, guide4.w))).mul(0.25)), mix(mix(0.75, rand.w.mul(0.36).add(0.34), edge), select(bed, mix(0.3, 0.7, clipped), clamp(high.mul(0.85).add(shown.mul(0.2)), 0, 1)), smoothstep(0.05, 0.45, shown))));
		const among = crown.mul(0.95); // hairShader.js
		under.assign(select(fine, under, min(clamp(mix(under, 0.7, among).mul(shapeShade(firm)), 0, 1), mix(mix(0.36, 0.7, among), 1, rise))));
		under.assign(select(fine, under, max(under, float(1).sub(wet).mul(float(1).sub(firm)).mul(smoothstep(0.35, 0.9, less))))); // hairShader.js
		under.assign(select(bed, max(under, guide4.w.mul(0.55).mul(float(1).sub(wet)).mul(float(1).sub(firm)).mul(smoothstep(0.02, 0.15, t))), under)); // hairShader.js: dark brown on the crown, not black
		under.mulAssign(float(1).sub(back1.mul(0.32).mul(smoothstep(0.34, 0.54, dot(below.xyz, p).add(below.w)))));
		const [upNow, downNow] = readCount(vec4(p.add((u.hsCrop.value > 0 ? outward.mul(float(2).sub(wet)) : outward).mul(round.w.mul(1.2 / u.hsCount.value.image.width))), 1).toVar()); // hairShader.js hsCounted. (A dry crop asks further out: it lies so close that some hairs asked a cell of the head itself, and it had dark clouds)
		waysUp.assign(upNow);
		waysDown.assign(downNow);
		// deep in the gap between two curls it is dark; a hair that lies outside on them keeps its light, or dark ones made a net over the lit
		const way1 = countTurn.mul(normalize(p.sub(round.xyz).add(vec3(1e-6)))).toVar();
		const over1 = dot(way1.mul(way1), mix(waysDown.xyz, waysUp.xyz, step(0, way1)));
		under.mulAssign(float(1).sub(min(deep, 1).mul(smoothstep(mix(0.42, 0.3, dark), mix(0.9, 0.75, dark), inward)).mul(smoothstep(0.3, 3, over1).mul(0.55).add(0.35))).max(0.05));
		under.assign(select(fine, under, max(under, heavy.mul(select(bed, veil.mul(0.7), mix(0.48, 0.7, smoothstep(0.35, 0.65, t)))).mul(smoothstep(0.15, 0.4, t))))); // hairShader.js: no hair of a clump is a drawn black line
		under.assign(select(fine.or(bed), under, mix(under, fract(lead.mul(0.618).add(0.1)).mul(0.65).add(0.35), heavy.mul(0.7).mul(joined)))); // and no two clumps are as dark
		under.assign(max(under, stray.mul(smoothstep(0.3, 0.7, t)).mul(0.75)));
		const hand1 = byHand(builder), top = hand1 ? float(0).toVar() : null; // (a program without colours by hand has nothing of this)
		if (hand1) {
			const own1 = vec4(0).toVar();
			T.If(handAt.x.greaterThan(0.5), () => {
				// hsHand: each hair has its own depth of colour, on short hair much more so
				const brief = float(1).sub(smoothstep(0.4, 0.75, long.abs()));
				const alongIt = clamp(shown.add(fract(rand.z.mul(5.3).add(rand.y.mul(2.9))).sub(0.5).mul(shown.mul(float(1).sub(shown)).mul(0.6).add(brief.mul(shown).mul(0.5)))), 0, 1).toVar();
				const way = handOf.mul(vec4(cell(int(0), row(guide.x)).add(M.mul(root.add(select(fine, vec3(0), lock)))), 1)).xyz.toVar();
				const quarter = dot(step(vec3(0), lock), vec3(0.31, 0.47, 0.23)).add(select(handAt.x.greaterThan(2.5), 0, rand.x.mul(3.7)));
				const luck = fract(rand.y.mul(5.37).add(select(handAt.x.greaterThan(3.5), 0, quarter))).toVar();
				const eye1 = handOf.mul(vec4(cameraPosition, 1)).xyz.toVar(), toward1 = dot(way.xz, eye1.xz).div(max(length(way.xz).mul(length(eye1.xz)), 1e-6)).toVar(), now1 = handOf.mul(vec4(p, 1)).xyz.toVar(), past1 = dot(now1.xz, eye1.xz).div(max(length(now1.xz).mul(length(eye1.xz)), 1e-6)), turned1 = smoothstep(0.15, 0.55, way.z.div(max(length(way.xz), 1e-6))).mul(0.35).toVar(), inside1 = max(float(1).sub(smoothstep(turned1.sub(0.2), turned1.add(0.25), toward1)).mul(smoothstep(0.3, 0.5, alongIt)), handAt.w.mul(float(1).sub(smoothstep(turned1.sub(0.35), turned1.add(0.05), past1))).mul(smoothstep(0.25, 0.4, alongIt))).mul(float(1).sub(brief)).toVar();
				const later = fract(rand.y.mul(7.9).add(0.17)).mul(0.3).mul(float(1).sub(brief)).toVar();
				const low1 = lowOf(T, way, select(fract(rand.y.mul(3.71).add(0.3)).lessThan(0.17), float(1).sub(brief), float(0)), alongIt.sub(later).add(0.08));
				const under1 = max(inside1, low1.mul(mix(step(fract(rand.y.mul(3.71).add(0.3)), 0.37).mul(smoothstep(0.36, 0.56, alongIt.sub(later))), 1, brief)));
				own1.assign(handLayers(T, u.hsMap, way, select(fine.and(root4.w.lessThanEqual(0)), alongIt.mul(0.3), alongIt), handAt.z, handAt.x, luck, under1, vec2(fract(rand.x.mul(11.3).add(rand.w.mul(5.9))), fract(rand.z.mul(9.7).add(rand.x.mul(3.3)))), top, handAt.y, fract(rand.y.mul(5.37).add(dot(step(vec3(0), lock), vec3(0.31, 0.47, 0.23)))), smoothstep(-0.45, -0.1, toward1)));
				top.mulAssign(smoothstep(-0.1, 0.3, toward1));
				// hairMapShader.js hsHand: where it is thin some hairs take more of it, and cool colours differ more from hair to hair
				own1.mulAssign(float(1).sub(own1.w).mul(fract(rand.x.mul(7.7).add(rand.z.mul(3.1))).sub(0.5)).mul(min(1, own1.w.mul(4))).mul(1.4).add(1));
				const most = max(own1.y, own1.z).toVar(), cool = clamp(most.sub(own1.x).div(max(most, 1e-4)), 0, 1);
				own1.assign(vec4(own1.xyz.mul(mix(float(1), T.exp2(rand.x.sub(0.5).mul(1.1).add(rand.y.sub(0.5).mul(0.9)).sub(0.35)), cool)), own1.w));
			});
			for (const [to, k] of [[tangent4, 'x'], [outward4, 'y'], [sizes, 'z'], [place4, 'w']]) to.w.assign(own1[k]);
		}
		place.assign(p);
		p.addAssign(up.mul(width).mul(0.55).mul(float(1).sub(smoothstep(0.1, 0.4, t).mul(float(1).sub(stubble))))); // not half under the skin
		p.addAssign(normalize(p.sub(round.xyz).add(up.mul(1e-4))).mul(tall).mul(0.007).mul(crops).mul(smoothstep(0, select(fine, 0.5, 0.15), t))); // hairShader.js: on the skin, not half in it
		p.addAssign(up.mul(atLine).mul(tall).mul(0.003).mul(float(1).sub(smoothstep(0.05, 0.3, t))));
		// a strand picked by itself lies over its neighbours (handOut in hairMapShader.js)
		if (hand1) {
			const eyeWay = cameraPosition.sub(p).toVar();
			p.addAssign(eyeWay.mul(top.mul(both ? 1 : across.mul(0.4).add(1)).mul(min(0.3, tall.mul(0.2).div(max(length(eyeWay), 1e-4))))));
		}
		p.addAssign(normalize(toEye).mul(select(first, heavy, 0)).mul(mix(0.034, 0.018, smoothstep(-0.15, 0.25, dot(countTurn.mul(away1), ahead))).add(smoothstep(0, 0.4, dot(away1, eye1)).mul(smoothstep(0.08, 0.3, t)).mul(fract(rand.y.mul(61.7)).mul(0.75).add(0.25)).mul(select(view.x.lessThan(0), 0, 0.15))).mul(tall).mul(smoothstep(0.02, 0.2, t))));
		// hairShader.js: the locks of the crown lie over the next layer, each hair by its own amount (a whole lock at once threw a hard shade on the next)
		p.addAssign(normalize(toEye).mul(select(fine.or(bed).or(first).or(view.x.lessThan(0)), 0, 1)).mul(hangs).mul(0.05).mul(tall).mul(smoothstep(0.1, 0.6, up.y)).mul(smoothstep(0, 0.4, dot(away1, eye1))).mul(smoothstep(0.08, 0.3, t)).mul(fract(rand.y.mul(61.7).add(rand.x)).mul(0.75).add(0.25)));
		if (both) return p;
		p.addAssign(side.mul(across).mul(width).mul(select(view.x.lessThan(0), 1, leaving))); // (under 0: its shadow, that one stays)
		// where this corner was in the last picture: as far back as its first guide moved. Without it the view takes the bare ribbon
		// for its last place, and nothing of the hair is smoothed over frames (fxCover.js deformNode has the same rule)
		T.positionPrevious.assign(u.hsWas ? p.sub(cell(k, row(guide.x)).sub(textureLoad(u.hsWas.value, ivec2(k, row(guide.x))).xyz)) : p);
		return p;
	})();

	const own = wet.mul(b.z);
	// the highlight in the hair's own colour (hairShader.js TRT): none on a hair that is mostly the skin under it
	const tinted = b.y.mul(0.2).mul(float(1).sub(own.mul(0.65))).mul(float(1).sub(fade)).mul(float(1).sub(fade));
	const kind = varying(rand, 'vHairR');
	/** the way out of the head here, and out of the lock along T2 (hairShader.js hsAway, hsRope) */
	const awayAt = () => normalize(cameraViewMatrix.mul(vec4(place.sub(round.xyz), 0)).xyz);
	const rope = (/** @type {any} */ T2) => {
		const flat = awayAt().toVar();
		flat.subAssign(T2.mul(dot(flat, T2)));
		flat.divAssign(max(length(flat), 1e-4));
		const x = clamp(aside1, -1, 1).toVar(); // read past its edge on a sliver of a hair: a black dot
		return flat.mul(sqrt(float(1).sub(x.mul(x)))).add(cross(T2, flat).mul(x));
	};
	/** the strands of the wide hair that carries a wet curl: hairShader.js hsGrain */
	const grain = () => {
		const broad = select(thread.greaterThan(1.5).or(carries.lessThanEqual(1)), 0, float(1).sub(glint));
		const seed = kind.y.mul(6.2832), y0 = clamp(edgeOf, -1, 1), y = y0.add(sin(y0.mul(4).add(seed.mul(7))).mul(0.16)).add(sin(along.mul(9).add(seed.mul(3))).mul(0.1)).toVar();
		return broad.mul(smoothstep(5, 11, lockPx.mul(0.8))).mul(sin(y.mul(13).add(seed.mul(5))).mul(0.6).mul(sin(along.mul(17).add(y.mul(5)).add(seed)).mul(0.35).add(0.65)).add(sin(y.mul(7.3).add(seed.mul(11)).add(along.mul(6))).mul(0.4)));
	};
	/** hsPigment in hairShader.js: more pigment is a deeper colour, not a greyer one */
	const shade = Fn(() => {
		const r = kind.x.mul(2).sub(1);
		const lockR = kind.y.mul(2).sub(1).mul(smoothstep(0.03, 0.4, along)).mul(float(1).sub(own.mul(0.6)));
		const light = dot(ownColor.rgb, vec3(0.3, 0.59, 0.11)).toVar();
		const soaked = clamp(float(-2.75).div(log(clamp(light, 0.004, 0.9))).sub(0.61), 0.1, 4.5).add(1).toVar(); // hairShader.js hrSoak
		const uneven = r.mul(0.7).mul(light.mul(3).add(1)).add(lockR.mul(1.5).mul(mix(0.4, 1, max(own, smoothstep(0.35, 0.8, long.abs())))).mul(light.mul(4.5).add(0.25))).mul(b.x).add(1).add(mix(0.35, -0.35, along)).toVar();
		const much = mix(uneven, max(0.5, uneven.sub(1).mul(0.3).add(1)), own).mul(own.mul(soaked.mul(soaked).mul(float(1).sub(long.abs()).mul(light.mul(1.2).add(0.8)).add(1)).sub(1)).add(1));
		const c = clamp(ownColor.rgb, 0.004, 0.99).toVar();
		const more = sqrt(clamp(much, 0.2, 64)).sub(1).toVar();
		// a soaked lock is darker toward its sides (hairShader.js aslant)
		const T2 = normalize(cameraViewMatrix.mul(vec4(tangent, 0)).xyz).toVar();
		const aslant = dot(rope(T2), normalize(cross(T2, T.positionViewDirection).add(vec3(1e-6)))).toVar();
		const yellow = c.g.div(max(c.r, 1e-3)).toVar();
		const body = c.mul(mix(pow(c, vec3(more)), vec3(pow(dot(c, vec3(0.3, 0.59, 0.11)), more)), 0.65)).mul(float(1).sub(own.mul(mix(mix(0.35, 0.7, smoothstep(0.6, 2.5, wide)), 0.9, drenched.mul(0.6))).mul(float(1).sub(heavy.mul(0.5))).mul(aslant).mul(aslant)))
			.mul(float(1).sub(drenched.mul(mix(0.85, 0.45, curls)).mul(float(1).sub(smoothstep(0.2, 0.65, clamp(under, 0, 1)))).mul(float(1).sub(fade)))); // hairShader.js: between the clumps it is next to black (curls less: beside a face that was a black flap)
		return mix(body, vec3(dot(body, vec3(0.3, 0.59, 0.11))), damp.mul(own).mul(0.45)).mul(float(1).sub(damp.mul(own).mul(1.2))).mul(grain().mul(own).mul(0.42).add(1)).mul(mix(vec3(1), mix(vec3(0.63, 0.53, 0.49), vec3(0.656, 0.513, 0.503), smoothstep(0.42, 0.6, yellow).mul(float(1).sub(smoothstep(0.85, 1.05, yellow))).mul(float(1).sub(smoothstep(0.5, 0.8, c.b.div(max(c.g, 1e-3)))))), own.mul(curls).mul(smoothstep(0.12, 0.4, light)))); // hairShader.js hsDamp
	})();
	const tintOf = () => ownColor.rgb.div(max(max(max(ownColor.r, ownColor.g), ownColor.b), 1e-3));
	// the metal part takes its share of the colour away: give it back, or a soft head is a darker head. 1.4: no light comes through a strand here
	const colorNode = mix(shade.mul(mix(1.4, 1.3, rich).mul(mix(1, kind.w.mul(kind.w).mul(kind.w).mul(1.2).add(0.74), rich)).mul(mix(1, mix(mix(0.55, 0.3, dark), 1, smoothstep(0.15, 0.6, under)), rich)).mul(pow(tintOf(), vec3(rich.mul(kind.x.mul(0.14)))))).div(float(1).sub(tinted)), skin.mul(float(1).sub(own.mul(0.22))), fade);
	/** what one hair lets on, by its colour (hairShader.js hsPass) */
	const through = () => {
		const s = log(clamp(mix(shade, vec3(dot(shade, vec3(0.3, 0.59, 0.11))), 0.4), 0.004, 0.99)).div(5.888);
		return exp(s.mul(s).mul(-1.57)).mul(0.95);
	};
	/** hairShader.js hsGaps @param {any} n */
	const gaps = (n) => {
		const even = mix(0.7, 0.3, own);
		return pow(n.mul(even).add(1), vec3(float(-1).div(even)));
	};
	/** what is left of a light behind that many hairs (RE_Direct_Hair) @param {any} hits */
	const left = (hits) => {
		const n = hits.mul(mix(kind.y.mul(0.7).add(0.65), 1, own)).toVar();
		const pass = through();
		const clear = gaps(vec3(n)).x;
		return max(gaps(vec3(1).sub(pass).mul(n)).sub(clear), 0).mul(0.7).add(clear);
	};
	/** the shine's own colour: soaked through, that of the soaked hair (the dry one's was pale green on brown) */
	const glow = () => {
		const deep = shade.toVar();
		return mix(tintOf(), deep.div(max(max(max(deep.r, deep.g), deep.b), 1e-3)), drenched);
	};
	/** The one line of shine on a soaked lock (hairShader.js hsLine). Here all of it that no light changes, worked out once a pixel: written out for every lamp, this
	 * view took a second longer over each new one. Call it where the lighting starts @param {any} builder */
	const lineParts = (builder) => {
		const bare = plainHair(builder);
		/** the lock across its line, its colour; how bright it is and how narrow; a clump's own brightness, and how much of it is that; what stays of a clump's behind others */
		const [flat, side2, tone] = [0, 1, 2].map(() => vec3(0).toVar());
		const [bright1, narrow] = [0, 1].map(() => float(0).toVar());
		const [lump, lumped, kept] = bare ? [] : [0, 1, 2].map(() => float(0).toVar());
		T.If(wet.greaterThan(0), () => {
			const T2 = normalize(cameraViewMatrix.mul(vec4(tangent, 0)).xyz).toVar();
			flat.assign(awayAt());
			flat.subAssign(T2.mul(dot(flat, T2)));
			flat.divAssign(max(length(flat), 1e-4));
			const x = clamp(aside1, -1, 1).toVar(); // (`rope`)
			side2.assign(flat.mul(sqrt(float(1).sub(x.mul(x)))).add(cross(T2, flat).mul(x)));
			tone.assign(mix(vec3(1), glow(), mix(drenched.mul(0.3).add(0.55), select(carries.greaterThan(1), heavy.mul(0.25).add(0.3), select(band.greaterThan(0.5), 0.55, 0.7)), glint)));
			const times = lockPx.div(select(carries.greaterThan(1).and(thread.greaterThan(0.5)), 2, max(2, wide.mul(1.2)))).toVar();
			const most = max(30, times.mul(times).mul(1.4)).toVar(); // four pixels and two hairs
			const thin = min(800, most).mul(float(1).sub(drenched.mul(0.7).mul(float(1).sub(glint.mul(0.6))))).toVar();
			const close = smoothstep(30, 500, thin).toVar();
			const ends = smoothstep(0.02, 0.35, along).mul(float(1).sub(smoothstep(0.55, 0.98, along))).toVar();
			const many = select(thread.greaterThan(1.5), 0, glint).toVar(), broad = select(thread.greaterThan(1.5), 0, float(1).sub(glint)).toVar(); // hairShader.js
			const out1 = countTurn.mul(normalize(place.sub(round.xyz))).toVar();
			const among = float(1).sub(many.mul(smoothstep(0.12, 0.42, dot(out1, ahead))).mul(float(1).sub(smoothstep(0.85, 0.97, dot(out1, upward))))).toVar();
			const spread = among.mul(float(1).sub(broad.mul(0.3))).mul(own).mul(drenched.mul(mix(5, 1.2, clamp(thread.sub(2), 0, 1))).mul(mix(1, band, glint)).add(1)).mul(mix(1, band.mul(0.7).add(0.5), glint)).mul(max(0, long)).mul(mix(0.48, 0.7, close)).mul(mix(ends, sqrt(ends), close)).mul(float(1).sub(fade)).mul(sqrt(thin.div(150)));
			const y = clamp(edgeOf, -1, 1);
			const luck = fract(kind.y.mul(vec3(7.13, 13.7, 29.3))).toVar();
			const bright = select(fract(kind.y.mul(17.9)).greaterThan(0.72), light1.mul(smoothstep(3, 6, wide)).mul(smoothstep(0.02, 0.25, along)).mul(float(1).sub(smoothstep(0.6, 0.95, along))), 0).toVar(); // hairShader.js: not on a thin hair
			const strip = select(thread.greaterThan(0.5), max(2, wide), clamp(lockPx.mul(0.36).mul(broad.mul(1.2).add(1)), 2.5, broad.mul(9).add(7))).toVar();
			const run = along.mul(luck.z.mul(11).add(13)).mul(select(thread.greaterThan(0.5).and(thread.lessThan(2.5)), 1.8, 1)).add(luck.x.mul(6.2832)).toVar(), bump = sin(run.add(sin(run.mul(0.43).add(luck.y.mul(6.2832))).mul(1.2))).mul(0.5).add(0.5).toVar(); // hairShader.js
			const core = y.mul(strip).div(clamp(strip.mul(mix(0.25, 0.5, luck.y)).mul(float(1).sub(glint.mul(0.4))), float(2).sub(glint.mul(0.4)), broad.mul(4).add(3.2))).div(select(thread.greaterThan(2.5), mix(1, bump.mul(0.65).add(0.35), glint), mix(1, bump.mul(0.85).add(0.15), many))).toVar();
			const soft = float(1).sub(y.mul(y));
			const ends1 = mix(smoothstep(0.02, mix(0.2, 0.5, luck.z), along).mul(float(1).sub(smoothstep(mix(0.4, 0.75, luck.y), mix(0.8, 1, luck.z), along))), smoothstep(0.02, 0.15, along).mul(float(1).sub(smoothstep(0.8, 1, along))), max(many, broad));
			const one = select(thread.greaterThan(1.5), 1, curls.mul(0.4).mul(many).add(1).mul(float(1).sub(broad.mul(float(0.84).sub(sin(run.mul(0.23).add(luck.z.mul(6.2832))).mul(0.12)))))).mul(own).mul(max(0, long)).mul(carries.sub(1)).mul(mix(mix(broad.mul(0.4).add(0.2), 1, luck.x.mul(luck.x)), select(thread.greaterThan(2.5), luck.x.mul(luck.x).mul(1.8).add(0.24).mul(bump.mul(bump)).mul(sin(run.mul(0.31).add(luck.y.mul(9))).mul(0.4).add(0.6)), select(thread.greaterThan(1.5), luck.x.mul(luck.x).mul(3.36).add(0.168).mul(exp(along.sub(mix(0.15, 0.6, luck.y)).div(mix(0.12, 0.38, luck.z)).toVar().pow(2).negate())), luck.x.mul(luck.x).mul(select(thread.greaterThan(0.5), 1.6, 0.95)).add(0.2).mul(bump.mul(bump)).mul(sin(run.mul(0.31).add(luck.y.mul(9))).mul(0.4).add(0.6)).mul(among))), glint)).mul(mix(many.mul(0.3).add(0.1), 0.75, close)).mul(ends1).mul(mix(many.mul(select(thread.greaterThan(0.5), 1.1, 0.6)).add(0.25), 1.2, smoothstep(-0.25, 0.55, normalize(place.sub(round.xyz)).y))).mul(select(thread.greaterThan(0.5), mix(0.55, 1, close), 1).mul(exp(core.mul(core).mul(-2))).add(soft.mul(soft).mul(select(thread.greaterThan(0.5), mix(0.5, 0.2, close), float(0.2).sub(glint.mul(0.14)))))).mul(float(1).sub(fade));
			const streak = grain().toVar();
			const single = one.mul(bright.mul(bump).mul(bump).mul(5).add(1)).mul(select(streak.lessThan(0), streak.mul(0.85).add(1), streak.mul(streak).mul(streak).mul(5).add(1)));
			narrow.assign(select(carries.greaterThan(1), float(12).sub(many.mul(7)).add(bright.mul(4)), min(most, thin.div(max(ends.mul(ends), 0.04)))));
			if (bare) bright1.assign(select(carries.greaterThan(1), single, spread.mul(carries)));
			else {
				// a clump has one soft ribbon, one in three with a sharp core; some run on to the tips (hairShader.js hsLock)
				const up1 = normalize(place.sub(round.xyz)).y.toVar();
				const tip = fract(kind.y.mul(41.3)).toVar(), low = step(0.55, tip), stop1 = mix(0.42, 0.8, tip.div(0.55)).toVar(), slow = sin(along.mul(luck.z.mul(5).add(5)).add(luck.x.mul(6.2832))).mul(0.5).add(0.5).toVar();
				const way = smoothstep(0.02, 0.2, along).mul(mix(float(1).sub(smoothstep(stop1.sub(0.2), stop1.add(0.06), along)), mix(1, 1.3, smoothstep(0.4, 0.7, along)).mul(float(1).sub(smoothstep(0.86, 1, along))), low));
				const fine1 = y.mul(wide).div(1.6).toVar();
				const ribbon = soft.mul(soft).mul(0.75).add(select(luck.x.greaterThan(0.66), slow.mul(0.3).mul(exp(fine1.mul(fine1).mul(-2))), 0));
				lump.assign(ribbon.mul(select(fract(kind.y.mul(19.3)).greaterThan(0.64), 0.42, 0.25)).mul(own).mul(max(0, long)).mul(carries.sub(1)).mul(way).mul(slow.mul(0.55).add(0.45)).mul(luck.y.mul(0.6).add(0.4)).mul(smoothstep(1.5, 3.5, wide)).mul(float(1).sub(fade)));
				bright1.assign(select(carries.greaterThan(1), single, spread.mul(carries).mul(mix(1, 1.6, heavy)).mul(float(1).sub(heavy.mul(0.45).mul(float(1).sub(max(smoothstep(0.5, 0.9, up1).mul(0.9), smoothstep(0.3, 0.6, along))))))));
				lumped.assign(select(carries.greaterThan(1), heavy, 0));
				kept.assign(smoothstep(0.08, 0.4, along).mul(fract(kind.y.mul(53.7)).mul(0.7).add(0.3)).mul(heavy).mul(0.5));
			}
		});
		const T2 = normalize(cameraViewMatrix.mul(vec4(tangent, 0)).xyz).toVar();
		/** the line in the light from there, in its colour @param {any} to @param {any} seen what hairs in the way leave of that light */
		return (to, seen) => {
			const h = normalize(to.add(T.positionViewDirection)).toVar();
			const s = dot(h, T2).toVar();
			const faces = clamp(dot(side2, normalize(h.sub(T2.mul(s)))), 0, 1).toVar();
			const own1 = bright1.mul(pow(faces, narrow));
			return tone.mul(bare ? own1 : mix(own1, lump.mul(pow(faces, 5)), lumped)).mul(exp(s.mul(s).mul(-1.2))).mul(bare ? seen : max(seen, kept));
		};
	};
	// how thick the hair is on the way out. Lines: outward as for the hairs beside it. By each one's own cross-way normal
	// one spike was lit and the next one black
	const open = () => (lines ? normalize(cameraViewMatrix.mul(vec4(outward, 0)).xyz) : normalView);
	/** what is left of the light from all round. Lines: by the thinner of the two ways out; behind a neck the way outward goes through all of the hair */
	const dim = () => {
		const by = (/** @type {any} */ n) => owned(mixed(turned(n)));
		const n = (lines ? min(by(open()), by(normalView)) : by(normalView)).toVar();
		return exp(n.mul(-0.15)).mul(mix(0.6, 1, exp(n.mul(-0.3))));
	};
	const setupLightingModel = () => {
		const model = new W.MeshStandardNodeMaterial().setupLightingModel();
		const direct = model.direct;
		/** the light straight from lamps that comes to this hair, after the scene's shadow and the hairs in its way; null = no such lamp @type {any} */
		let got = null;
		/** lineParts @type {any} */
		let line = null;
		const start = model.start;
		model.start = function (/** @type {any} */ builder) {
			line = lineParts(builder);
			return start.call(this, builder);
		};
		model.direct = function (/** @type {any} */ light, /** @type {any} */ builder) {
			const shone = light.reflectedLight.directSpecular;
			const before = vec3(shone).toVar();
			const lit = light.lightColor.mul(left(toward(light.lightDirection).toVar())).toVar(); // asked once: it reads the grid
			if (got) got.addAssign(lit);
			else got = vec3(lit).toVar();
			const done = direct.call(this, { ...light, lightColor: lit }, builder);
			// soaked, a hair has no glint of its own: the lock has the one line below. This one is a ball's, and so bright on wet hair that a twelfth of it was still a grey patch on the crown
			const crownward = float(1).sub(smoothstep(0.15, 0.5, along)).toVar();
			const glare = shone.sub(before).mul(mix(1, 2, crownward.mul(rich))).toVar();
			glare.divAssign(max(glare.r, max(glare.g, glare.b)).mul(rich).mul(mix(0.6, 0.3, crownward)).add(1)); // at a parting with the light behind it the hair burnt out
			if (u.hsCrop.value > 0 || u.hsShine.value > 0) T.If(wet.lessThan(1), () => {
				// Dry straight hair shines along its hairs, not as a ball does (one milky spot): each hair at its own height, some much brighter than others, broken on its way
				const T2 = normalize(cameraViewMatrix.mul(vec4(tangent, 0)).xyz);
				const luck = fract(kind.x.mul(vec3(7.13, 13.7, 29.3)).add(kind.y.mul(3.7))).toVar();
				// on black the band was a hard white hoop: half as bright, its edges spread from hair to hair
				const black = float(1).sub(smoothstep(0.008, 0.03, dot(shade, vec3(0.3, 0.59, 0.11)))).toVar();
				const at = dot(T2, light.lightDirection.add(T.positionViewDirection)).add(luck.x.sub(0.5).mul(mix(0.22, 0.45, black))).add(fract(kind.y.mul(5.3)).sub(0.5).mul(mix(0.12, 0.5, hangs))).toVar();
				const broken = smoothstep(0, 0.9, fract(along.mul(luck.z.add(1)).add(luck.y)).sub(0.5).abs().mul(2));
				const some = luck.y.mul(luck.y).mul(luck.y).mul(1.6).add(0.15).mul(broken.mul(0.75).add(0.25)).toVar();
				const lobe = (/** @type {number} */ wide1, /** @type {number} */ off) => exp(at.add(off).div(wide1).pow(2).mul(-0.5));
				const shines = lobe(0.09, 0.08).mul(mix(vec3(1), tintOf(), 0.45)).add(lobe(0.2, -0.12).mul(tintOf()).mul(0.5)); // off its skin, and through it in its own colour
				const streaks = lit.mul(shines).mul(some).mul(smoothstep(-0.1, 0.5, dot(normalView, light.lightDirection))).mul(mix(0.17, 0.085, black)).mul(mix(1, 0.6, hangs));
				glare.assign(mix(glare.mul(some.mul(0.15)).mul(mix(vec3(1), tintOf(), 0.5)).add(streaks), glare, wet));
			});
			shone.assign(before.add(glare.mul(float(1).sub(own)).mul(mix(vec3(1), mix(tintOf().mul(kind.y.mul(0.5).add(0.15)), pow(tintOf(), vec3(0.4)).mul(vec3(1, 0.9, 0.7)).mul(0.8), smoothstep(0.88, 0.92, fract(kind.y.mul(5.7))).mul(float(1).sub(smoothstep(0.85, 0.95, kind.x))).mul(smoothstep(0.3, 0.55, along))), rich))));
			T.If(wet.greaterThan(0), () => { light.reflectedLight.directSpecular.addAssign(light.lightColor.mul(select(carries.greaterThan(1), 0.45, 0.2)).mul(line(light.lightDirection, gaps(vec3(towardAll(light.lightDirection).mul(0.45)))))); }); // dry hair does not pay for it
			return done;
		};
		// light from all round shines on it too, in the hair's own colour (hairShader.js RE_IndirectDiffuse_Hair)
		const indirect = model.indirect;
		model.indirect = function (/** @type {any} */ builder) {
			const done = indirect.call(this, builder);
			const { irradiance, reflectedLight } = builder.context;
			const tint = tintOf();
			// how much of the sky a hair mirrors (hrFacing in hairShader.js)
			const T2 = normalize(cameraViewMatrix.mul(vec4(tangent, 0)).xyz);
			const V = T.positionViewDirection;
			// which way is out: from where the hair is now, not from its root (hairShader.js hsSkyAt)
			const here = cameraViewMatrix.mul(vec4(normalize(place.sub(round.xyz).mul(vec3(1, 0.5, 1)).add(vec3(0, 1e-4, 0))), 0)).xyz;
			const facingOut = normalize(mix(normalView, here, smoothstep(0.15, 0.5, along).mul(0.85))).toVar();
			const N = normalize(mix(normalize(V.sub(T2.mul(dot(V, T2))).add(facingOut.mul(1e-3))), facingOut, 0.4)).toVar();
			const sky = smoothstep(-0.9, 0.7, dot(N.mul(dot(N, V)).mul(2).sub(V), normalize(cameraViewMatrix.mul(vec4(0, 1, 0, 0)).xyz)));
			// the second, soft shine further down, by its height (hairShader.js hsSkyAt)
			const down = place.y.sub(round.y).div(round.w).add(0.2).add(kind.y.sub(0.5).mul(0.3)).toVar();
			const again = float(1).add(exp(down.mul(down).div(-0.075)).mul(fract(kind.y.mul(7.31)).mul(0.55).add(0.45)).mul(float(1).sub(own)).mul(smoothstep(0.2, 0.45, along)).mul(mix(0.06, 1, smoothstep(0.4, 0.8, long.abs()))).mul(mix(10, 4, rich)));
			// (wet waves and curls keep a quarter of it, half in the hair's colour: with less, all between their shines was one black mass; white it was ash, and wholly in its colour brown hair was copper)
			const waves = select(thread.lessThan(1.5), float(1).sub(glint), 0).toVar();
			const facing = clamp(float(1).sub(dot(normalView, T.positionViewDirection).abs()), 0, 1);
			const shine = min(mix(0.12, 0.3, own), pow(facing, 5).mul(0.9535).add(0.0465)).mul(min(2, a.x.mul(1.5).mul(own.mul(0.45).add(1)).add(own.mul(0.2))));
			reflectedLight.indirectSpecular.addAssign(mix(vec3(1), tint, max(float(1).sub(own.pow(4)).mul(mix(0.7, 1, rich)), waves.mul(own).mul(0.5))).mul(mix(1, 0.75, rich)).mul(irradiance).mul(1 / Math.PI).mul(shine).mul(exp(owned(mixed(turned(open()))).mul(-0.5))).mul(mix(1, mix(0.08, 0.28, waves), smoothstep(0, 0.5, own))).mul(own.mul(2).add(1).mul(0.3)).mul(mix(sky.mul(3).add(0.5), 1, own)).mul(again));
			// from hair to hair and out again (hairShader.js `lit`)
			const paint = clamp(shade, 0.004, 0.99).toVar();
			const less = sqrt(mix(0.8, 0.45, smoothstep(0.25, 0.95, under).mul(float(1).sub(smoothstep(0.7, 1, along).mul(0.6))).mul(float(1).sub(own)).mul(float(1).sub(fade)))).sub(1).toVar();
			const lit = paint.mul(mix(pow(paint, vec3(less)), vec3(pow(dot(paint, vec3(0.3, 0.59, 0.11)), less)), 0.65));
			reflectedLight.indirectDiffuse.addAssign(max(lit.sub(paint), vec3(0)).mul(mix(1, 0.4, rich)).mul(irradiance).mul(1 / Math.PI).mul(exp(owned(mixed(turned(open()))).mul(-0.3))));
			// what lies deep gets light that went from hair to hair, in their own warm colour: never black, never grey
			if (lines) reflectedLight.indirectDiffuse.addAssign(paint.mul(tintOf()).mul(irradiance).mul(1 / Math.PI).mul(max(0, float(0.35).sub(dim()))));
			// In the head's own shadow, behind a neck, no lamp comes and the count above does not know it as deep: it was a black hole.
			// There, and only there, light from hair to hair in the hair's plain colour. For lines and strips alike.
			if (got) reflectedLight.indirectDiffuse.addAssign(paint.mul(irradiance).mul(clamp(float(SHADE_MOST).div(dot(paint, vec3(0.3, 0.59, 0.11)).add(1e-3)), 0, SHADE_FILL)).mul(wet.mul(SHADE_WET).add(1)).mul(mix(SHADE_NEAR, 1, smoothstep(1, 1.8, dot(below.xyz, place).add(below.w)))).mul(1 / Math.PI).mul(float(1).sub(smoothstep(0.1, 1, dot(got, vec3(0.3, 0.59, 0.11)).div(max(dot(irradiance, vec3(0.3, 0.59, 0.11)), 1e-4))))));
			// light from all round that went through spikes on its way comes out golden brown: with the bare hair colour, only darker, blond shade is olive.
			// For lines and strips alike, or a head changes colour as it comes near. Less taken from the blue, or it is amber.
			const lost = float(1).sub(dim()).toVar();
			const brown = pow(tintOf(), lost.mul(vec3(3, 3, 1.2))).mul(lost.mul(0.8).add(1));
			reflectedLight.indirectDiffuse.mulAssign(mix(vec3(1), brown, smoothstep(0.85, 0.95, view.w).mul(float(1).sub(wet))));
			const above = normalize(normalize(cameraViewMatrix.mul(vec4(0, 1, 0, 0)).xyz).mul(mix(1, 0.3, clamp(thread.sub(1), 0, 1))).add(awayAt().mul(0.9))); // hairShader.js
			T.If(wet.greaterThan(0), () => { reflectedLight.indirectSpecular.addAssign(line(above, gaps(vec3(mixed(turned(above)).mul(0.1)))).mul(select(carries.greaterThan(1), 1.1, mix(1.4, 3.08, clamp(thread.sub(2), 0, 1)))).mul(irradiance).mul(1 / Math.PI)); }); // dry hair does not pay for it
			return done;
		};
		return model;
	};
	const aoNode = Fn(() => {
		return dim();
	})();
	// the scene's shadow is asked where the hair ends, toward its strongest light: its own mass is in the count already
	const toKey = uniform(new W.Vector3(0, 1, 0)).onRenderUpdate((/** @type {any} */ frame, /** @type {any} */ self) => void keyLight(frame.scene, self.value));
	const receivedShadowPositionNode = Fn(() => {
		const o = place.sub(round.xyz).toVar();
		const h = dot(o, toKey).toVar();
		return place.add(toKey.mul(max(0, sqrt(max(0, h.mul(h).sub(dot(o, o)).add(round.w.mul(round.w)))).sub(h))));
	})();
	const normalNode = Fn(() => {
		const T2 = normalize(tangent);
		// the strand's own cross-way normal, leaning toward where the head faces
		const n = normalize(outward).toVar();
		n.assign(normalize(n.sub(T2.mul(dot(n, T2)).mul(float(1).sub(hangs.mul(0.75).mul(float(1).sub(smoothstep(0.4, 0.7, along))).mul(smoothstep(-0.1, 0.4, dot(cameraViewMatrix.mul(vec4(n, 0)).xyz, T.positionViewDirection)))))))); // long hair keeps some of its own tilt, or where it starts to hang all of it goes dark at one height (not on the inside, below a chin)
		return normalize(cameraViewMatrix.mul(T.vec4(n, 0)).xyz);
	})();
	const roughnessNode = clamp(sqrt(a.y.mul(float(1).sub(own.mul(0.45)))).add(0.05), 0.2, 1);
	return { positionNode, normalNode, colorNode, roughnessNode, metalnessNode: tinted, aoNode, receivedShadowPositionNode, setupLightingModel, ...(both ? { wide: both.y } : {}) };
}

/** @type {WeakMap<any, { light: any, look: number }>} */
const keys = new WeakMap();
/** The way to the scene's strongest light that throws a shadow from afar; looked for again now and then.
 * @param {any} scene @param {{ set: Function, sub: Function, normalize: Function, setFromMatrixPosition: Function, lengthSq: () => number }} out */
export function keyLight(scene, out) {
	if (!scene) return;
	let k = keys.get(scene);
	if (!k || --k.look < 0) {
		/** @type {any} */
		let light = null;
		scene.traverseVisible((/** @type {any} */ o) => {
			if (o.isDirectionalLight && o.castShadow && !(light && light.intensity >= o.intensity)) light = o;
		});
		keys.set(scene, (k = { light, look: 60 }));
	}
	if (!k.light) return;
	const e = k.light.target?.matrixWorld?.elements ?? [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
	out.setFromMatrixPosition(k.light.matrixWorld);
	out.sub({ x: e[12], y: e[13], z: e[14] });
	if (!(out.lengthSq() > 0)) out.set(0, 1, 0);
	out.normalize();
}

/** A material marked `softShadow` (the head under long hair) reads the shadow maps softly (hairShader.js SOFT_SHADOW); all others as before.
 * The renderer keeps one shadow node per light for every material, so the choice is made where its filter is built, once per program.
 * @param {any} W three/webgpu @param {any} T three/tsl */
export function softShadows(W, T) {
	const proto = W.ShadowNode?.prototype;
	if (!proto || proto.softHair) return;
	const usual = proto.getShadowFilterFn;
	const { Fn, texture, reference, float, vec2, floor } = T;
	// (what it is given does not go through Fn's own arguments: there the light's shadow came out as something else, and no program was built)
	const either = (/** @type {any} */ inputs) => Fn((/** @type {any} */ builder) => {
		if (!builder.material?.softShadow) return T.PCFShadowFilter(inputs);
		const { depthTexture, shadowCoord, shadow, depthLayer } = inputs;
		const size = reference('mapSize', 'vec2', shadow).toVar();
		const at = floor(shadowCoord.xy.mul(size).add(0.5)).toVar(), s = shadowCoord.xy.mul(size).add(0.5).sub(at).toVar();
		const hump = [[6, -5, 5, -4, -3.5], [28, -11, 16, -4, -1.5], [17, 11, 5, 7, 0.5], [1, 5, 0, 1, 2.5]].map(([w0, w1, o0, o1, from]) => {
			const w = s.mul(w1).add(w0).toVar();
			return { w, to: s.mul(o1).add(o0).div(w).add(from).add(at).div(size).toVar() };
		});
		const sum = float(0).toVar();
		for (const y of hump)
			for (const x of hump) {
				let depth = texture(depthTexture, vec2(x.to.x, y.to.y));
				if (depthTexture.isArrayTexture) depth = depth.depth(depthLayer);
				sum.addAssign(depth.compare(shadowCoord.z).mul(x.w.x).mul(y.w.y));
			}
		return sum.div(2704);
	})();
	proto.getShadowFilterFn = function (/** @type {number} */ type) {
		return type === W.PCFShadowMap ? either : usual.call(this, type);
	};
	proto.softHair = true;
}

/** Does this program read colours by hand? Its material says so. What draws a head with another material (its shadow, the outline of what is selected) never does
 * @param {any} builder */
const byHand = (builder) => builder.material?.handColours === true;
/** Is this the program of hair that is not long? Then nothing of the heavy clumps and of how each lock of a long head is lit is in it: asked by a number, a
 * bob's took half as long again to make. What draws a head with another material (its shadow) has it all. @param {any} builder */
const plainHair = (builder) => builder.material?.plainHair === true;
/** Parts a head's programs have only where they are used: 1 = colours by hand, 2 = what only long hair has (strands and lines)
 * @param {any} at hrMapAt or hsMapAt @param {{ value: number }} [falls] hsFalls */
export const partsAsked = (at, falls) => (wantsHand(at) ? 1 : 0) + (falls && falls.value > 0.5 ? 2 : 0);
/** gives a material these parts @param {any} m @param {() => string} key its program's name without @param {number} parts @param {boolean} [strands] */
export const withParts = (m, key, parts, strands = false) =>
	Object.assign(m, parts & 1 && { handColours: true }, strands && { plainHair: !(parts & 2) }, { customProgramCacheKey: () => key() + (parts & 1 ? '|hand' : '') + (strands && !(parts & 2) ? '|plain' : '') });

/** A head's first colour by hand, or hair that gets long: its programs with that part (partsAsked) are made beside the drawing (cinematicView.js), and it is drawn without
 * them for that long. They are made for a stand-in: the same object with the same material but for that, so three finds them under the same key
 * when the head itself changes over. @param {any} object @param {any} m its material @param {(m: any) => void} over what changes a material over
 * @param {{ here: () => boolean, put: () => void, make: (o: any) => Promise<any> }} o is it still the same head; it has them now; how they are made */
export function handJob(object, m, over, { here, put, make }) {
	/** @type {any} */
	let twin = null;
	let version = -1;
	return {
		material: m,
		prepare() {
			if (!here()) return Promise.resolve();
			version = m.version;
			twin = Object.assign(new m.constructor(), m);
			delete twin._listeners; // (its own: it is thrown away alone)
			over(twin);
			const o = Object.create(object);
			// no hair for hairInOnePiece (cinematicView.js): nobody waits for it, so it is made between the pictures, a little at a time
			Object.assign(o, { material: twin, children: [], frustumCulled: false, visible: true, strandUniforms: null, onBeforeRender() {}, onAfterRender() {} });
			return make(o);
		},
		/** what was made does not fit any more: water came meanwhile */
		stale: () => here() && version >= 0 && version !== m.version,
		put() {
			if (!here()) return;
			over(m);
			m.needsUpdate = true;
			put();
		},
		/** once a picture has taken the programs over */
		drop() {
			twin?.dispose();
			object.giveBack?.(); // gone meanwhile (hairStrands.js): what this put on the card for it since
		}
	};
}

/** hmRead and hmLit in hairMapShader.js: the colour by hand at a place of the scalp and that far along a hair, times how much of it there is
 * @param {any} T three/tsl @param {{ value: any }} map @param {any} q the way out from the middle of the head @param {any} t @param {any} wet */
function handNodes(T, map, q, t, wet, layer = 0) {
	const { vec2, vec3, vec4, float, atan, length, min, max, clamp, floor, mix, pow, step, select } = T;
	const from = q.toVar(), flat = length(from.xz).toVar(), r = min(1, atan(flat, from.y).div(2.51327412)).mul(0.5);
	const at = clamp(from.xz.mul(r).div(max(flat, 1e-6)).add(0.5).mul(48), 0.5, 47.5).toVar(), s = clamp(t, 0, 1).mul(7).toVar(), a = min(floor(s), 6).toVar();
	const read = (/** @type {any} */ row) => T.texture(map.value, at.add(vec2(0, row.mul(48).add(layer * 384))).div(vec2(48, 1536))).level(0).onRenderUpdate(() => map.value);
	const c = mix(read(a), read(a.add(1)), s.sub(a)).toVar(), k = c.xyz.div(max(c.w, 1e-4)).toVar();
	return select(c.w.lessThan(0.004), vec4(0), vec4(mix(k.div(12.92), pow(k.add(0.055).div(1.055), vec3(2.4)), step(float(0.04045), k)).mul(wet).mul(c.w), c.w));
}

/** hmAll in hairMapShader.js: all layers of it @param {any} T three/tsl @param {{ value: any }} map @param {any} q @param {any} t @param {any} wet @param {any} more @param {any} luck this tress's number @param {any} under @param {any} [hair] this hair's own two numbers @param {any} [top] is told whether it is a strand picked by itself @param {any} [lock] half a lock, as an angle @param {any} [group] the number of the few hairs it hangs with @param {any} [side] is this side of the head the one that is looked at */
function handLayers(T, map, q, t, wet, more, luck, under, hair = T.vec2(0.5), top = T.float(0).toVar(), lock = T.float(0.08), group = T.float(0.5), side = T.float(1)) {
	const { vec4, float, max, clamp } = T, way = q.toVar(), along = t.toVar();
	const c = handNodes(T, map, T.select(more.greaterThan(1.5).and(more.lessThan(2.5)), way.add(T.vec3(0, 0, T.length(way).mul(0.3).mul(T.fract(group.mul(8.9)).sub(0.5)))), way).toVar(), T.select(more.greaterThan(1.5).and(more.lessThan(2.5)), clamp(along.add(T.fract(group.mul(3.7)).sub(0.5).mul(0.36).mul(T.smoothstep(0, 0.2, along)).mul(float(1).sub(T.smoothstep(0.6, 1, along)))), 0, 1), along).toVar(), wet).toVar();
	const over = (/** @type {any} */ on, /** @type {any} */ much) => c.assign(vec4(c.xyz.mul(float(1).sub(much)).add(on.xyz.div(max(on.w, 1e-4)).mul(much)), float(1).sub(float(1).sub(c.w).mul(float(1).sub(much)))));
	T.If(more.greaterThan(1.5), () => {
		const from1 = T.select(more.greaterThan(2.5).and(more.lessThan(3.5)), clamp(along.add(group.sub(0.5).mul(0.4).mul(T.smoothstep(0, 0.3, along)).mul(float(1).sub(T.smoothstep(0.7, 1, along)))), 0, 1), along).toVar();
		const to1 = T.select(more.lessThan(2.5), way.add(T.vec3(0, 0, T.length(way).mul(0.34).mul(T.fract(group.mul(5.3)).sub(0.5)))), way).toVar();
		const lights = handNodes(T, map, to1, from1, wet, 1).toVar(), inner = handNodes(T, map, way, along, wet, 2).toVar(), one = handNodes(T, map, way, along, wet, 3).toVar();
		const tone = T.exp2(hair.y.sub(0.5).mul(0.9)).mul(T.smoothstep(0, 0.12, along).mul(0.35).add(0.65)).toVar();
		const woven = T.select(more.greaterThan(3.5), max(T.step(hair.x, T.smoothstep(0.05, 0.4, along).mul(0.3).add(0.3)), T.smoothstep(0.7, 1, lights.w)), float(1));
		// (behind a neck it is near black here, bright in the normal view: lifted)
		over(vec4(inner.xyz.mul(T.mix(tone, float(1), 0.5)).mul(T.smoothstep(0.3, 0.72, along).mul(0.75).add(0.75)), inner.w), inner.w.mul(under).toVar());
		const taken = clamp(lights.w.mul(T.select(more.greaterThan(3.5), float(1.16).sub(T.smoothstep(0.3, 0.85, way.y.div(max(T.length(way), 1e-6))).mul(0.65)), float(1.16))).sub(luck).div(0.16), 0, 1).toVar(), pick = clamp(float(1).sub(T.smoothstep(0, 0.22, lock.mul(0.95))), 0.15, 0.75).toVar(), single = T.smoothstep(pick.sub(0.04), pick.add(0.04), one.w).mul(T.smoothstep(0, 0.05, along.sub(hair.x.mul(0.06)))).mul(T.mix(float(1), T.step(0.12, T.fract(hair.x.mul(5.7))), 0.8)).mul(side).toVar();
		const deep = T.fract(group.mul(7.3)), three = T.exp2(T.floor(deep.mul(3)).sub(1).mul(T.vec3(0.24, 0.32, 0.42))), much3 = T.smoothstep(0.2, 0.5, lights.w).toVar(), some = clamp(lights.w.mul(1.3).sub(float(1).sub(much3).mul(0.09)), 0.13, 1).toVar(), few = T.smoothstep(float(1).sub(some), float(1.18).sub(some), group);
		const much = T.select(more.greaterThan(3.5), taken.mul(T.mix(woven, T.smoothstep(0.2, 0.5, deep).mul(0.4).add(0.35), 0.35)), T.select(more.greaterThan(2.5), taken, T.mix(taken, few.mul(T.min(much3.mul(0.19).add(0.66), lights.w.div(max(some.sub(0.09), 0.05)))), 0.5))).toVar();
		over(vec4(lights.xyz.mul(T.vec3(0.46, 0.36, 0.27)), lights.w), T.select(more.lessThan(2.5), T.smoothstep(0.3, 0.55, lights.w).mul(0.8), 0).toVar());
		over(vec4(lights.xyz.mul(T.mix(tone, float(1), 0.3)).mul(three), lights.w), much);
		over(vec4(one.xyz.mul(tone), one.w), single);
		top.assign(max(max(single, inner.w.mul(under).mul(0.25)), T.select(more.greaterThan(3.5), T.smoothstep(0, 0.3, taken).mul(0.4), 0)));
	});
	return c;
}
/** hmLow there: how much it hangs under the crown's hair @param {any} T three/tsl @param {any} q @param {any} [bed] @param {any} [t] */
const lowOf = (T, q, bed = T.float(0), t = T.float(0)) => T.max(T.float(1).sub(T.smoothstep(-0.4, -0.05, q.y.div(T.max(T.length(q), 1e-6)).sub(bed.mul(0.3)))), bed.mul(T.smoothstep(0.5, 0.75, t)));

/** The lines of hair painted on a head (hairShader.js hrNoise and what BODY does with it): -1..1, and how dark the gaps between its wet locks are. Each fades out before it is finer than a pixel
 * @param {any} T three/tsl @param {any} at the place on the head @param {any} span @param {any} n lines round the head @param {any} wide how much of the way round one pixel is @param {any} wet @returns {{ strand: any, gap: any }} */
function paintedLines(T, at, span, n, wide, wet) {
	const { vec2, vec3, float, floor, fract, dot, mix, atan, clamp, max, abs, smoothstep } = T;
	/** @param {any} x @param {any} y */
	const hash = (x, y) => {
		const q = fract(vec3(x, y, x).mul(0.1031)).toVar();
		q.addAssign(dot(q, q.yzx.add(33.33)));
		return fract(q.x.add(q.y).mul(q.z));
	};
	/** @param {any} x wraps after `per` @param {any} per @param {any} y */
	const noise = (x, per, y) => {
		const p = vec2(x, y).toVar(), i = floor(p).toVar(), f = p.sub(i).toVar();
		f.assign(f.mul(f).mul(float(3).sub(f.mul(2))));
		const wrap = (/** @type {any} */ v) => v.sub(per.mul(floor(v.div(per)))).toVar();
		const a = wrap(i.x), b = wrap(i.x.add(1));
		return mix(mix(hash(a, i.y), hash(b, i.y), f.x), mix(hash(a, i.y.add(1)), hash(b, i.y.add(1)), f.x), f.y).mul(2).sub(1).toVar();
	};
	const across = atan(at.z, at.x).div(6.2832).add(0.5).toVar(), tip = clamp(span.x.sub(at.y).div(span.y), 0, 1).toVar();
	const locks = max(4, floor(n.div(12).add(0.5))).toVar();
	const keep = float(1).sub(smoothstep(vec3(0.3), vec3(0.9), vec3(locks, n, n.mul(3)).mul(wide))).toVar();
	const big = noise(across.mul(locks), locks, tip.mul(2)).mul(keep.x).toVar();
	const mid = noise(across.mul(n).add(big), n, tip.mul(5).add(17)).mul(keep.y).toVar();
	const fine = noise(across.mul(n).mul(3).add(mid), n.mul(3), tip.mul(9).add(41)).mul(keep.z);
	const cells = floor(locks.mul(1.5)).toVar();
	const draw = wet.mul(float(1).sub(smoothstep(0.3, 0.9, wide.mul(cells)))).mul(mix(0.35, 1, tip)).toVar();
	const cell = fract(across.mul(cells).add(big.mul(0.35))).sub(0.5);
	return { strand: big.mul(0.3).add(mid.mul(0.45)).add(fine.mul(0.25)), gap: smoothstep(draw.mul(-0.3).add(0.499), 0.5, abs(cell)).mul(draw) };
}

/** The head under long hair (hairShader.js `hrRoom` and BODY): the scalp is in the hair's colour and in its shade, and at the
 * hairline and the parting the skin comes through. Without strands (`hrBare`: more heads than this screen grows hair on) it is hair painted on the head, as in hairShader.js.
 * @param {any} T three/tsl @param {Record<string, any>} u the hair look's uniforms, as nodes @param {any} napeMap its picture of the nape's short hairs (hairNape.js), a texture @param {{ value: any } | null} [handMap] its colours by hand, a uniform: another picture may come @returns {{ softShadow: boolean, colorNode: any, roughnessNode: any, metalnessNode: any }} */
export function scalpLook(T, u, napeMap, handMap = null) {
	const { Fn, texture, varying, select, float, vec2, vec3, mix, clamp, sin, abs, min, max, floor, fract, atan, dFdx, dFdy, length, dot, cross, smoothstep, step, pow, log, vec4, positionGeometry, positionView, cameraProjectionMatrix, materialColor, materialRoughness, materialMetalness } = T;
	const p = positionGeometry.sub(u.hrMid);
	/** hairShader.js hrLine @param {any} x @param {any} z */
	const line = (x, z) => {
		const wide = sin(z.mul(27).add(2)).mul(0.35).add(1);
		return abs(x.add(sin(z.mul(31)).mul(0.003)).add(sin(z.mul(12).add(1)).mul(0.006))).mul(11).div(wide).add(1.095).add(sin(z.mul(43).add(sin(z.mul(19)).mul(2))).mul(0.012));
	};
	const at = varying(vec3(dot(p, u.hrSide), dot(p, u.hrDown).negate(), dot(p, cross(u.hrDown, u.hrSide))), 'vHairAt');
	const look = Fn((/** @type {any} */ builder) => {
		if (builder.material?.isShadowPassMaterial) return vec4(0, 0, 0, 1); // a shadow has no colour, and its program was as long as the scalp's
		const [cap, span] = [u.hrCap, u.hrSpan];
		// the hair's own colour, or that by hand here (hairMapShader.js hrPaint)
		const own4 = u.hrOwn.toVar(), hand = float(0).toVar();
		if (handMap && byHand(builder))
			T.If(u.hrMapAt.x.greaterThan(0.5), () => {
				const under = span.x.sub(at.y), down1 = under.div(span.y).toVar();
				const round1 = atan(at.x, at.z.negate()).toVar(), streak = sin(round1.mul(113).add(sin(round1.mul(13)).mul(5))).mul(sin(down1.mul(38).add(sin(round1.mul(71)).mul(4)).add(sin(round1.mul(29)).mul(3)))).toVar();
				const clipped = u.hrBare.lessThan(0.5).and(cap.w.greaterThan(1.1)).and(cap.w.lessThan(1.5));
				const far1 = select(clipped, clamp(float(1.3).sub(at.z.div(cap.z).mul(1.4)), 0, 1).mul(clamp(down1.sub(0.4).mul(0.9).add(0.45).add(streak.mul(0.08)), 0, 0.9)), 0);
				const way = vec3(at.x, u.hrMapAt.y.mul(span.y).sub(under), at.z).toVar();
				const line = round1.mul(select(u.hrMapAt.x.greaterThan(3.5), 5, select(u.hrMapAt.x.greaterThan(2.5), 9, 16))).add(sin(down1.mul(9).add(round1.mul(3))).mul(0.35)), tress = fract(sin(floor(line).mul(12.9898)).mul(43758.5453));
				const c = handLayers(T, handMap, way, select(u.hrBare.greaterThan(0.5), down1.div(max(cap.x, 0.05)), far1), u.hrMapAt.z, u.hrMapAt.x, select(u.hrBare.greaterThan(0.5).or(clipped), tress, 0.5), lowOf(T, way));
				// clipped hair: its tone goes up and down, and thin colour comes in streaks (hrPaint)
				T.If(clipped, () => {
					hand.assign(c.w);
					c.mulAssign(float(1).sub(c.w).mul(min(1, c.w.mul(4))).mul(streak).add(1));
					c.assign(vec4(c.xyz.mul(T.exp2(streak.mul(0.35).sub(0.15))), c.w));
				});
				T.If(c.w.greaterThan(0), () => void own4.assign(vec4(select(own4.w.greaterThan(0.5), own4.xyz, materialColor.rgb).mul(float(1).sub(c.w)).add(c.xyz), 1)));
			});
		const front = clamp(at.z.div(cap.z).mul(1.4), 0, 1);
		const round = atan(at.x, at.z);
		const edge = sin(round.mul(9)).mul(0.015).add(sin(round.mul(23).add(1)).mul(0.008)).sub(fract(sin(floor(round.mul(260)).mul(12.9898)).mul(43758.5453)).mul(0.006));
		const nape = select(cap.w.greaterThan(1.1).and(cap.w.lessThan(1.5)), clamp(float(0.3).sub(at.z.div(cap.z).mul(1.4)), 0, 1), 0);
		const room = cap.x.mul(float(1).sub(front.mul(0.6).mul(cap.y))).add(nape.mul(smoothstep(0.12, 0.45, min(own4.w, 1).mul(dot(own4.xyz, vec3(0.3, 0.59, 0.11)))).mul(-0.08).add(0.28))).add(edge).sub(span.x.sub(at.y).div(span.y)).toVar();
		const tooth = abs(sin(round.mul(9).add(sin(round.mul(4).add(0.6)).mul(1.9)))), clump = sin(round.mul(6.3).add(2)).mul(0.4).add(0.6); // hairShader.js: between soaked clumps the shade ends sooner
		room.subAssign(u.hrSoak.mul(u.hrB.z).mul(nape).mul(tooth.mul(clump).mul(0.06).add(0.11)));
		room.assign(room.mul(float(0.62).sub(nape.mul(0.32))));
		const parted = line(at.x.div(span.y), at.z.div(span.y)).sub(clamp(at.z.div(cap.z).mul(1.5).add(0.75), 0, 1));
		const hairline = room.toVar();
		room.assign(select(cap.w.greaterThan(1.5), min(room, parted), room));
		const soon = select(cap.w.greaterThan(1.3).and(cap.w.lessThan(1.5)), u.hrSoak.mul(u.hrB.z).mul(clamp(at.z.div(cap.z).mul(1.4).add(0.1), 0, 1)), 0).toVar(); // hairShader.js hrFront
		// the skin's own water: these nodes stand where that one's would, and a wet head stayed pale here
		const film = smoothstep(0.275, 0.725, u.hrSoak).mul(select(cap.w.lessThan(0.5), 1, float(1).sub(smoothstep(soon.mul(-0.03).add(0.03), soon.mul(-0.07).add(0.12), room)))).toVar(); // hrFilm
		// wetShader.js: skin drinks no water, what one mesh wears further down does
		const worn = smoothstep(1.15, 1.45, span.x.sub(at.y).div(span.y)).mul(film).mul(clamp(materialRoughness.sub(0.2).mul(1.5), 0, 1)).mul(float(1).sub(materialMetalness)).toVar();
		const bareSkin = pow(max(materialColor.rgb, vec3(1e-4)), vec3(worn.mul(0.5).add(1))).mul(float(1).sub(mix(film.mul(0.22), worn.mul(0.42), smoothstep(1.15, 1.45, span.x.sub(at.y).div(span.y))))).toVar();
		const dry = select(own4.w.greaterThan(0.5), own4.xyz, materialColor.rgb).toVar();
		// a dry parting: skin, soft at both sides, in one kind of shading (hairShader.js hrDry)
		const dryLine = select(cap.w.greaterThan(1.5).and(hairline.greaterThan(0.11)), clamp(float(1).sub(u.hrSoak.mul(u.hrB.z).mul(2)), 0, 1), 0).toVar();
		room.assign(mix(room, hairline, step(0.001, dryLine)));
		// soaked: as dark as the strands, darkest between the locks, and a parting closes softly (hairShader.js hrSoaked, BODY)
		const wet = u.hrSoak.mul(u.hrB.z).toVar();
		const c = clamp(dry, 0.004, 0.99).toVar();
		const light = dot(c, vec3(0.3, 0.59, 0.11)).toVar();
		const more = clamp(float(-2.75).div(log(clamp(dot(dry, vec3(0.3, 0.59, 0.11)), 0.004, 0.9))).sub(0.61), 0.1, 4.5).toVar();
		const soaked = dry.mul(mix(pow(c, vec3(more)), vec3(pow(light, more)), 0.65)).mul(mix(vec3(1), vec3(0.6, 0.5, 0.46), clamp(own4.w.sub(1), 0, 1).mul(wet))).toVar(); // hrHoney
		const hair = mix(dry, soaked.mul(select(cap.w.greaterThan(1.5), 1, 0.4)), wet).toVar(); // hrDeep
		// hairShader.js hrParting
		const far = line(at.x.div(span.y), at.z.div(span.y)).sub(1.095);
		const ends = select(cap.w.greaterThan(1.5), wet.mul(smoothstep(-1, -0.6, at.z.div(cap.z))), 0);
		const way1 = at.z.div(span.y).toVar();
		const half1 = sin(way1.mul(53).add(sin(way1.mul(21)).mul(2))).mul(0.06).add(0.22);
		const beside = float(1).sub(smoothstep(1.2, 2.8, far)).mul(ends).toVar();
		const middle = float(1).sub(smoothstep(0, half1, far)).mul(sin(way1.mul(37)).mul(sin(way1.mul(83).add(1))).mul(0.2).add(0.6)).mul(smoothstep(0.031, 0.081, hairline)).mul(ends);
		const runsOut = float(1).sub(smoothstep(0.1, 0.6, far)).mul(float(1).sub(smoothstep(0.04, 0.1, hairline))).mul(ends);
		const deep = hair.mul(mix(1, 0.2, smoothstep(soon.mul(-0.07).add(0.09), soon.mul(-0.19).add(0.25), room).mul(wet).mul(float(1).sub(beside))));
		// 0.33: a scalp lies in the shade of its hair, and this view has no shade of its own for it
		const closed = select(cap.w.greaterThan(1.5), wet.mul(smoothstep(-0.45, 0.11, room)).mul(smoothstep(0.031, 0.081, hairline)), 0);
		const shade = max(smoothstep(soon.mul(0.03).sub(0.05), soon.mul(-0.075).add(0.11), room), closed).pow(2).mul(float(1).sub(runsOut.mul(0.8)));
		const pale = select(cap.w.greaterThan(1.1).and(cap.w.lessThan(1.5)).and(own4.w.greaterThan(0.5)), mix(clamp(at.z.div(cap.z).mul(-1.4).add(0.3), 0, 1).mul(0.8), 1.2, smoothstep(0.12, 0.45, dot(own4.xyz, vec3(0.3, 0.59, 0.11)))).mul(float(1).sub(wet)), 0); // hairShader.js hrPale
		// no strands stand on it: the hair is painted, lit from all sides and not in anything's shade
		const alone = u.hrBare.greaterThan(0.5).and(cap.w.greaterThan(0.5)), grows = select(alone, 0, 1);
		const [turnX, turnY] = [dFdx(at).toVar(), dFdy(at).toVar()], flat2 = max(dot(at.xz, at.xz), 1e-8).toVar(); // (out here: a derivative may stand in no branch)
		const wide = abs(at.x.mul(turnX.z).sub(at.z.mul(turnX.x))).add(abs(at.x.mul(turnY.z).sub(at.z.mul(turnY.x)))).div(flat2).div(6.2832).toVar();
		const lit = deep.mul(0.33).toVar(), rim = hair.mul(0.45).toVar(), dull = float(1).toVar();
		T.If(alone, () => {
			const { strand, gap } = paintedLines(T, at, span, max(u.hrA.w, 1), wide, wet);
			const line1 = strand.toVar();
			lit.assign(pow(max(dry.mul(line1.mul(u.hrB.x).mul(0.7).add(1)), vec3(1e-4)), vec3(wet.mul(0.15).add(1))).mul(float(1).sub(wet.mul(0.4))).mul(float(1).sub(gap.mul(0.75))));
			rim.assign(lit);
			dull.assign(clamp(line1.mul(0.5).add(0.45), 0, 1).mul(float(1).sub(wet.mul(0.5))));
		});
		const near = mix(mix(bareSkin, rim, shade.mul(mix(1, 0.92, grows))).mul(float(1).sub(shade.mul(grows).mul(0.5))), lit, mix(smoothstep(soon.mul(-0.075).add(0.1), soon.mul(-0.075).add(0.12), room), smoothstep(0.04, 0.16, hairline), select(cap.w.greaterThan(1.5), wet, 0))).mul(pale.mul(shade).mul(grows).add(1));
		// from afar (hairShader.js hrTone)
		const depth = select(cameraProjectionMatrix.element(3).w.greaterThan(0.5), 1, positionView.z).toVar(); // (1: a camera without perspective)
		const pace = length(dFdx(at)).div(max(length(dFdx(positionView)), 1e-9)).mul(abs(dFdx(positionView.x.div(depth)).mul(depth))).div(span.y);
		const where = vec2(atan(at.x, at.z.negate()).div(6.2832 * 0.62).add(0.5), span.x.sub(at.y).div(span.y).sub(0.35).div(0.65)).toVar();
		const [stepX, stepY] = [dFdx(where).toVar(), dFdy(where).toVar()];
		const nearBy = (/** @type {number} */ wide) => texture(napeMap, where).grad(stepX.mul(wide), stepY.mul(wide)).r;
		const close = float(1).sub(smoothstep(0, 0.55, where.y)).toVar();
		const dense = close.mul(2.5).mul(wet.add(1)).add(1).add(wet.mul(1.6)).toVar();
		const thick = (/** @type {any} */ x) => float(1).sub(pow(float(1).sub(x), dense));
		const mean = thick(nearBy(5)).toVar();
		const seen = smoothstep(0.0022, 0.0035, pace).mul(select(nape.greaterThan(0).and(own4.w.greaterThan(0.5)), 1, 0)).mul(grows);
		const pallor = smoothstep(0.04, 0.4, dot(own4.xyz, vec3(0.3, 0.59, 0.11)));
		const tone = mean.mul(seen);
		const stroke = clamp(thick(nearBy(0.6)).sub(mean).mul(mix(mix(1.7, 2.8, pallor), 1, wet)), mean.negate(), mean.mul(1.1)).mul(seen);
		const toned = mix(dry.mul(pow(max(dot(own4.xyz, vec3(0.3, 0.59, 0.11)), 0.004), -0.35).mul(1.4)), hair.mul(2), wet);
		const painted = hand.mul(float(1).sub(wet)).mul(smoothstep(0.04, 0.2, dot(own4.xyz, vec3(0.3, 0.59, 0.11)))).toVar(); // hairShader.js: dark strokes in a bright colour by hand
		const deepToned = mix(toned, min(toned, dry.mul(1.6)), close.mul(0.8)).mul(float(1).sub(painted.mul(0.3)));
		const under = max(mix(near, deepToned, tone).add(stroke.mul(mix(mix(dry.mul(mix(0.5, 1.9, pallor)), hair, wet), dry.mul(0.35), painted).sub(near))), vec3(0));
		const way = at.z.div(span.y).toVar();
		const bare = float(1).sub(smoothstep(0, sin(way.mul(53).add(sin(way.mul(21)).mul(2))).mul(0.045).add(0.135), far)).mul(clamp(at.z.div(cap.z).mul(1.5).add(0.75), 0, 1)).mul(smoothstep(0.11, 0.17, hairline)).mul(dryLine).mul(sin(way.mul(37)).mul(sin(way.mul(83).add(1))).mul(0.2).add(0.62));
		const passes = pow(max(select(own4.w.greaterThan(0.5), own4.xyz, materialColor.rgb), vec3(0)), vec3(0.5)).toVar();
		const through = min(vec3(1), mix(vec3(dot(passes, vec3(0.3, 0.59, 0.11))), passes, 0.4).mul(1.35).add(max(0, float(1).sub(dot(passes, vec3(0.3, 0.59, 0.11)).mul(2))).mul(0.7))); // the light there came through the hair
		const covered = cap.w.greaterThan(0.5);
		return vec4(select(covered, max(mix(under.mul(beside.mul(shade).mul(0.5).add(1)), bareSkin.mul(mix(1, select(own4.w.greaterThan(0.5), min(0.14, dot(own4.xyz, vec3(0.3, 0.59, 0.11)).mul(0.35).add(0.05)), 0.14), smoothstep(0.03, 0.15, hairline))), max(middle, runsOut.mul(0.9))).mul(float(1).sub(bare)).add(materialColor.rgb.mul(through).mul(bare.mul(0.45))), vec3(0)), bareSkin), select(covered, shade.mul(dull), 0));
	})().toVar();
	// skin under hair has no shine of its own: the lamp stood as a white spot on the crown
	// the crown of a soaked crop mirrored the sky: a grey bare spot between its locks
	const crown = select(u.hrCap.w.greaterThan(1.3).and(u.hrCap.w.lessThan(1.5)), u.hrSoak.mul(float(1).sub(smoothstep(0.06, 0.17, u.hrSpan.x.sub(at.y).div(u.hrSpan.y)))).mul(select(u.hrBare.greaterThan(0.5), 0, 1)), 0);
	return { softShadow: true, metalnessNode: mix(materialMetalness, 1, crown), colorNode: look.xyz, roughnessNode: mix(mix(materialRoughness, materialRoughness.mul(0.3).add(0.24), smoothstep(0.275, 0.725, u.hrSoak)), 1, look.w) };
}
