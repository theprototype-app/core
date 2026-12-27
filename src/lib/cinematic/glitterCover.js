// GLITTER ON HAIR IN THE CINEMATIC VIEW (the view's chunk): hair/hairGlitter.js as TSL nodes on the flakes' own material. The same
// flakes on the same hairs, the same tilts, the same small lights of a room: change both together. Drawn in the pass of the particles, over the finished
// hair (fxCover.js FX_LAYER): in the scene's own pass a flash of a few frames was smoothed away over time, and its depth cut a dark hole
// into the fine lines of hair (hairLines.js) that go over the picture.
import { handNodes, keyLight, strandNodes } from './hairCover.js';

/** @param {{ W: any, T: any }} o three/webgpu, three/tsl @param {Record<string, { value: any }>} u hairGlitter.js: the strands' uniforms and its own @param {any} sceneDepth the scene pass's: this pass has none */
export function flakeNodes({ W, T }, u, sceneDepth) {
	const { Fn, attribute, uniform, varying, vec2, vec3, vec4, mat3, float, int, ivec2, textureLoad, positionGeometry, cameraPosition, cameraViewMatrix, cameraProjectionMatrix, screenUV, normalize, cross, dot, length, max, abs, sqrt, min, fract, step, mix, pow, select, smoothstep, cos, sin, reflect } = T;
	const [corner, tilt, sits, guide, root] = [['aFlake', 'vec2'], ['aTilt', 'vec4'], ['aSits', 'vec2'], ['aGuide', 'vec4'], ['aRoot', 'vec4']].map(([n, t]) => attribute(n, t));
	const [at, look, view, cut, round, mapOf, was1, was2, from1, from2] = [u.hgAt, u.hgLook, u.hsView, u.hsCut, u.hsRound, u.hsMapOf, u.hgWas1, u.hgWas2, u.hgFrom1, u.hgFrom2].map((x) => uniform(x.value));
	const tall = uniform(1).onRenderUpdate(() => u.hsTall.value);
	const hair = strandNodes({ W, T }, u, 'flake').positionNode;
	const [colour, square, faceTo] = [varying(vec3(0), 'vFlake'), varying(vec3(0), 'vFlakeAt'), varying(vec3(0, 0, 1), 'vFlakeN')], place = varying(vec3(0), 'vFlakeP'), deep = varying(vec4(0), 'vFlakeZ');
	const cell = (/** @type {any} */ x, /** @type {any} */ y) => textureLoad(u.hsTex.value, ivec2(x, y)).xyz;
	const positionNode = Fn(() => {
		const from = hair.toVar(), p = from.xyz.toVar(), row = int(guide.x.add(0.5)), k = int(positionGeometry.y.add(0.5)), last = int(view.y.add(0.5));
		const start = cell(int(0), row).add(mat3(cell(last.add(1), row), cell(last.add(2), row), cell(last.add(3), row)).mul(root.xyz));
		const c = handNodes(T, u.hgMap, mapOf.mul(vec4(start, 1)).xyz.add(vec3(0, at.y, 0)), pow(positionGeometry.y.div(view.y), cut.z), float(1)).toVar();
		const there = select(at.x.greaterThan(0.5).and(c.w.mul(0.8).greaterThan(tilt.w)).and(c.w.greaterThan(0.004)), from.w, 0).toVar();
		const eye = cameraPosition.sub(p).toVar(), far = max(length(eye), 1e-4).toVar();
		eye.divAssign(far);
		const n = normalize(normalize(p.sub(round.xyz)).add(tilt.xyz.mul(look.z))).toVar(), faces = dot(n, eye).toVar();
		n.assign(select(faces.lessThan(0), n.negate(), n));
		const one = normalize(tilt.xyz).toVar(), two = normalize(cross(one, vec3(0.31, 0.89, 0.23)));
		colour.assign(c.xyz.div(max(c.w, 0.004)));
		// hairGlitter.js: silver has a tint
		const most = max(colour.x, max(colour.y, colour.z)).toVar(), grey = float(1).sub(smoothstep(0.1, 0.4, most.sub(min(colour.x, min(colour.y, colour.z))).div(max(most, 1e-3))));
		colour.mulAssign(mix(vec3(1), select(fract(tilt.w.mul(31)).lessThan(0.6), vec3(0.42, 0.68, 1), vec3(1, 0.62, 0.28)), grey));
		// at the head's outer edge they lie one behind the other: half as many there
		there.mulAssign(select(dot(normalize(p.sub(round.xyz)), eye).lessThan(0.45).and(fract(tilt.w.mul(57)).lessThan(0.5)), 0, 1));
		const litAt = (/** @type {any} */ eye, /** @type {any} */ n) => {
			const back = reflect(eye.negate(), normalize(n)).toVar(), room = smoothstep(vec2(at.w), vec2(1), cos(vec2(dot(back, one), dot(back, two)).mul(34).add(tilt.yx.mul(40)))).toVar();
			return room.x.mul(room.y);
		};
		const lit = max(litAt(normalize(from1.sub(p)), was1.mul(vec4(n, 0)).xyz), max(litAt(eye, n), litAt(normalize(from2.sub(p)), was2.mul(vec4(n, 0)).xyz)).mul(0.8)).toVar(); // (more than in the normal view: its light goes by the square)
		const pixel = far.div(max(abs(view.x), 1e-4)), wide = max(look.x.mul(1.1).mul(tall).mul(sits.y).mul(abs(faces).mul(0.45).add(0.55)), pixel.mul(0.7)).mul(lit.mul(0.7).add(1)).mul(smoothstep(mix(0.15, 0.5, smoothstep(0.65, 0.9, sits.y)), 0.95, lit)).mul(step(1e-3, there)); // (only the strong part of a flash is drawn, smaller and less bright than in the normal view, and four of five flakes: nothing here smooths it, and bright points glow)
		const right = normalize(cross(vec3(cameraViewMatrix.element(0).y, cameraViewMatrix.element(1).y, cameraViewMatrix.element(2).y), eye)).toVar(), turn = tilt.x.mul(9).toVar();
		const [x, y] = [corner.x.mul(cos(turn)).sub(corner.y.mul(sin(turn))), corner.x.mul(sin(turn)).add(corner.y.mul(cos(turn)))];
		square.assign(vec3(corner, lit.mul(lit).mul(sits.y.mul(sits.y).mul(sits.y)).mul(there)));
		// how much light comes to its place, not to its own face: a flash whose face lay away from the lamp was a black dot
		faceTo.assign(cameraViewMatrix.mul(vec4(normalize(p.sub(round.xyz)).add(eye.mul(0.4)), 0)).xyz);
		p.addAssign(normalize(cell(k, row).sub(cell(k.sub(1), row)).add(vec3(0, 1e-6, 0))).mul(sits.x));
		p.addAssign(eye.mul(look.y.mul(tall)));
		p.addAssign(right.mul(x).add(cross(eye, right).mul(y)).mul(wide));
		place.assign(p);
		deep.assign(cameraProjectionMatrix.mul(cameraViewMatrix.mul(vec4(p, 1))));
		return p;
	})();
	// as the hair (hairCover.js): the scene's shadow is asked where the hair ends, toward its strongest light. In the hair's own shadow a flash was black
	const toKey = uniform(new W.Vector3(0, 1, 0)).onRenderUpdate((/** @type {any} */ frame, /** @type {any} */ self) => void keyLight(frame.scene, self.value));
	const receivedShadowPositionNode = Fn(() => {
		const o = place.sub(round.xyz).toVar(), h = dot(o, toKey).toVar();
		return place.add(toKey.mul(max(0, sqrt(max(0, h.mul(h).sub(dot(o, o)).add(round.w.mul(round.w)))).sub(h))));
	})();
	return {
		positionNode,
		receivedShadowPositionNode,
		normalNode: normalize(faceTo),
		maskNode: dot(square.xy, square.xy).lessThan(1.25).and(deep.z.div(deep.w).lessThan(sceneDepth.sample(screenUV).x.add(1e-5))),
		colorNode: mix(colour, vec3(1), 0.04).mul(0.3),
		// (one that gives next to no light covers nothing: it was a dark dot on light hair)
		opacityNode: float(1).sub(smoothstep(0.35, 1.2, dot(square.xy, square.xy))).mul(smoothstep(0.07, 0.4, square.z)),
		roughnessNode: float(1), // (its flash is its shine: with a gloss of the material too, all flakes on one spot of the head burnt out together)
		metalnessNode: float(0),
		// white-hot in its middle (no more than that: brighter, its glow drew wide rings on the sky), its own colour at its rim
		outputNode: vec4(T.output.rgb.mul(square.z.mul(look.w).mul(0.6).min(34).mul(mix(1, 0.12, smoothstep(0.12, 0.6, dot(square.xy, square.xy)))).add(1)), T.output.a)
	};
}
