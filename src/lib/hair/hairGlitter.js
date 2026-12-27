// GLITTER ON HAIR (lazy: loaded where a head has some, `userData.hair.glitter`, a map in the format of the colours, hairMap.js): a few
// thousand flakes a head, a draw of its own, so the hair's programs do not know of it. A flake sits on one of the hairs that are drawn: it has
// that hair's own numbers and is bent by the same lines (hairShader.js), wet or dry. Each lies at a tilt of its own and is a small mirror: it
// flashes when its tilt sends a light to the eye and is a dull speck else, so nothing twinkles while nothing moves.
// @ts-ignore - no bundled three type declarations (project-wide)
import * as THREE from 'three';
import { get } from 'svelte/store';
import { reducedFlash } from '../motion.js';
import { STRAND_VERTEX } from './hairShader.js';
import { MAP_READ, NO_MAP } from './hairMapShader.js';

/** flakes a head, where it is thick everywhere */
export const FLAKES = { pc: 22000, phone: 13000, quest: 2500 };
/** the hair's own numbers a flake takes over */
const NAMES = ['aRoot', 'aOut', 'aLock', 'aGuide', 'aBlend', 'aRand'];

/** The hairs' own lines, with one thing more: a flake has no place where its hair has thinned out or is cut off. There they hung in the air under the tips */
const ENDS = 'hsGone = stay <= 0.0;';
export const HELD = 'float hgEdge;\n' + STRAND_VERTEX.replace(ENDS, 'hgEdge = loose ? 1.0 : (1.0 - smoothstep(0.2, 0.9, edge)) * (1.0 - smoothstep(0.35, 0.7, t));\n\thsGone = stay <= 0.0 || t > 0.88 * ends || width <= 0.0;');

/** how it is laid over the hair; the Cinematic view lays it over as it is, not added (fxCover.js) */
const LAID = { transparent: true, blending: THREE.AdditiveBlending, premultipliedAlpha: true, depthWrite: false };

const FLAKE = /* glsl */ `
attribute vec2 aFlake; // the corner of its square
attribute vec4 aTilt; // which way it lies, how thick the glitter must be for it
attribute vec2 aSits; // where between two links of its hair, how big
uniform sampler2D hgMap;
uniform vec4 hgAt; // is there any, how far its middle is from the colours' one, how sharp it flashes in a lamp, and in a room
uniform mat4 hsMapOf;
uniform vec4 hgLook; // how big, how far out of the hair, how unevenly they lie, how bright a flash is
// The hair's own count of what is in the way (hairCount.js) says for a WHOLE flake whether hair lies over it: asked at each of its pixels, single hairs cut it to slivers
uniform highp sampler3D hsCount;
uniform mat4 hsCountAt;
uniform mat3 hsCountTurn;
#ifdef HS_TWO
uniform highp sampler3D hsCountB;
uniform mat4 hsCountAtB;
uniform float hsGoes;
#endif
uniform vec4 hgSeen; // how many hairs may lie over it, how many may lie in front of where it is drawn: those cut it to crumbs, from how near a hairline there is none (and none on single loose hairs), how far it is drawn in front of its hair
float hgIn(highp sampler3D grid, mat4 box, vec3 p, vec3 g) {
	float edge = 0.5 / float(textureSize(grid, 0).z);
	vec3 q = (box * vec4(p, 1.0)).xyz;
	q.z = clamp(q.z * 0.5, edge, 0.5 - edge);
	return dot(g * g, mix(textureLod(grid, q + vec3(0.0, 0.0, 0.5), 0.0).xyz, textureLod(grid, q, 0.0).xyz, step(0.0, g)));
}
float hgHits(vec3 p, vec3 way) {
	vec3 g = hsCountTurn * way;
	float n = hgIn(hsCount, hsCountAt, p, g);
#ifdef HS_TWO
	n = mix(hgIn(hsCountB, hsCountAtB, p, g), n, hsGoes);
#endif
	return n;
}
varying vec3 vFlake;
varying vec4 vFlakeAt; // where in its square; how strongly it flashes: is it in the way of one of a room's many small lights; how much wider than the flake its square is, for the glow
vec3 hgP, hgN;
uniform mat4 hgWas1, hgWas2; // from how it lies now to how it lay a moment ago, and two
uniform vec3 hgFrom1, hgFrom2; // where the eye was then
float hgLit(vec3 eye, vec3 n) {
	vec3 back = reflect(-eye, normalize(n)), one = normalize(aTilt.xyz), two = normalize(cross(one, vec3(0.31, 0.89, 0.23)));
	vec2 room = smoothstep(vec2(hgAt.w), vec2(1.0), cos(vec2(dot(back, one), dot(back, two)) * 34.0 + aTilt.yx * 40.0));
	return room.x * room.y;
}
void hgFlake() {
	hsStrand();
	int g0 = int(mod(aGuide.x, 512.0) + 0.5), last = int(hsView.y + 0.5);
	vec3 root = texelFetch(hsTex, ivec2(0, g0), 0).xyz + mat3(texelFetch(hsTex, ivec2(last + 1, g0), 0).xyz, texelFetch(hsTex, ivec2(last + 2, g0), 0).xyz, texelFetch(hsTex, ivec2(last + 3, g0), 0).xyz) * aRoot.xyz;
	vec4 c = hmRead(hgMap, (hsMapOf * vec4(root, 1.0)).xyz + vec3(0.0, hgAt.y, 0.0), hsK.x);
	if (hgAt.x < 0.5 || c.a <= aTilt.w || c.a < 0.004) hsGone = true;
	vFlake = hmLit(c, 1.0).rgb / max(c.a, 0.004);
	// silver without a tint of its own is dandruff: some are cool, some warm. A coloured one keeps its colour
	float most = max(vFlake.r, max(vFlake.g, vFlake.b)), grey = 1.0 - smoothstep(0.1, 0.4, (most - min(vFlake.r, min(vFlake.g, vFlake.b))) / max(most, 1e-3));
	vFlake *= mix(vec3(1.0), fract(aTilt.w * 31.0) < 0.6 ? vec3(0.42, 0.68, 1.0) : vec3(1.0, 0.62, 0.28), grey);
	vec3 eye = cameraPosition - hsP;
	float far = max(length(eye), 1e-4);
	eye /= far;
	// it lies on its hair, more or less
	hgN = normalize(normalize(hsN) + aTilt.xyz * hgLook.z);
	float cell = 2.24 * hsRound.w / float(textureSize(hsCount, 0).x), own1 = fract(aRand.w * 7.3 + position.y * 0.37);
	if (hgHits(hsP + eye * 0.6 * cell, eye) > hgSeen.x * (0.4 + 1.2 * own1) || hgHits(hsP + eye * hgSeen.w * hsTall, eye) > hgSeen.y || hgEdge > hgSeen.z) hsGone = true;
#ifdef HS_APART
	// a phone's hairs are straight between few corners: a flake on the true line hung beside the head
	if (dot(normalize(hsP - hsRound.xyz), eye) < 0.33) hsGone = true;
#endif
	if (dot(normalize(hsP - hsRound.xyz), eye) < 0.4 && fract(aTilt.w * 57.0) < 0.5) hsGone = true; // at the outer edge they lie one behind the other: half as many
	float faces = dot(hgN, eye);
	if (faces < 0.0) hgN = -hgN; // both its sides shine
	// one lamp lights next to none of them, a room is full of small bright things: about every 10 degrees one, others for each flake. Lit for 3 degrees, one in twelve.
	// An eye and a film see a moment, not an instant: in a fast turn it comes and goes over three pictures of a film (hgWas, moments), and on a still head nothing changes
	float lit = max(hgLit(normalize(hgFrom1 - hsP), mat3(hgWas1) * hgN), 0.55 * max(hgLit(eye, hgN), hgLit(normalize(hgFrom2 - hsP), mat3(hgWas2) * hgN)));
	float pixel = far / max(abs(hsView.x), 1e-4), own = hgLook.x * hsTall * pow(aSits.y, 1.5), wide = max(own * (0.55 + 0.45 * abs(faces)), 0.7 * pixel) * (1.0 + 0.7 * lit); // (a flash looks bigger than its flake)
	vec3 right = normalize(cross(vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]), eye)), over = cross(eye, right);
	float turn = aTilt.x * 9.0;
	vec2 at = mat2(cos(turn), sin(turn), -sin(turn), cos(turn)) * aFlake;
	float glow = lit * aSits.y * aSits.y * aSits.y; // (a few are much brighter than the rest: all alike they were beads)
	vFlakeAt = vec4(aFlake, glow, 1.0 + HG_WIDE * min(glow, 1.0));
	if (glow < 0.05) hsGone = true; // at rest it is not seen: drawn, it was a grey disc
	hgP = hsP + normalize(hsT) * aSits.x + eye * (hgSeen.w * hsTall) + (right * at.x + over * at.y) * (fract(aTilt.w * 13.0) < 0.3 ? 1.25 : 1.0) * wide * vFlakeAt.w;
}
`;

/** How the head lay and where the eye was a moment ago (33 ms, one picture of a film) and two: kept picture by picture. @returns {(time: number, map: THREE.Matrix4, eye: THREE.Vector3, own: any) => void} */
export function trail() {
	/** @type {{ time: number, map: THREE.Matrix4, eye: THREE.Vector3 }[]} */
	let past = [];
	return (time, map, eye, own) => {
		const last = past.at(-1);
		if (last && (time < last.time || time - last.time > 200)) past = []; // back in time, or long not drawn: nothing was before
		if (past.at(-1)?.time === time) past.pop();
		past.push({ time, map: map.clone(), eye: eye.clone() });
		while (past.length > 2 && past[1].time <= time - 67) past.shift();
		for (const [i, ms] of [33, 66].entries()) {
			const then = past.findLast((x) => x.time <= time - ms) ?? past[0];
			own['hgWas' + (i + 1)].value.copy(then.map).invert().multiply(map);
			own['hgFrom' + (i + 1)].value.copy(then.eye);
		}
	};
}

/** @param {any} strands hairStrands.js mesh @param {any} grown what grew it: `flakes()` says how it is made
 * @param {'pc' | 'phone' | 'quest'} tier */
export function growGlitter(strands, grown, tier) {
	const { u, when, hairs, links, crowd, crop, from } = grown.flakes();
	const many = FLAKES[tier];
	let seed = 11;
	const rand = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
	const geometry = new THREE.InstancedBufferGeometry();
	// each twice where hair is marked: the mark lets half of its light through, then it is gone and all of it comes (one stronger drawing is cut off at white, and halved)
	geometry.setIndex([0, 1, 2, 2, 1, 3, 0, 1, 2, 2, 1, 3]);
	geometry.setAttribute('aFlake', new THREE.Float32BufferAttribute([-1, -1, 1, -1, -1, 1, 1, 1], 2));
	const on = new Uint32Array(many), own1 = new Float32Array(many * 11); // (its own numbers in one: WebGPU takes eight lists, the hair has six)
	const step = grown.long() / links;
	/** short hair has less room; a phone has few as it is */
	const room = crop ? 0.5 : tier === 'pc' ? Math.min(1, 0.3 + 0.35 * (grown.long() / Math.max(1e-3, u.hsTall.value))) : 1;
	for (let i = 0; i < many; i++) {
		on[i] = Math.floor(rand() * hairs);
		const row = Math.min(links, Math.max(1, Math.round(links * rand() ** (1 / crowd))));
		const [z, a] = [rand() * 2 - 1, rand() * Math.PI * 2], r = Math.sqrt(1 - z * z);
		// the middle of the hair at that link; its tilt; where between two links, how big; its hair
		own1.set([0, row, row, r * Math.cos(a), r * Math.sin(a), z, rand(), (rand() - 0.5) * step, 0.65 + 1.05 * rand() ** 2.5, on[i], 0], i * 11);
	}
	const packed = new THREE.InstancedInterleavedBuffer(own1, 11);
	for (const [name, size, at] of /** @type {[string, number, number][]} */ ([['position', 3, 0], ['aTilt', 4, 3], ['aSits', 2, 7], ['aPlace', 1, 9], ['aCorner', 1, 10]]))
		if (name !== 'aCorner' || tier !== 'pc') geometry.setAttribute(name, new THREE.InterleavedBufferAttribute(packed, size, at));
	for (const name of NAMES) geometry.setAttribute(name, new THREE.InstancedBufferAttribute(new Float32Array(many * from()[name].itemSize), from()[name].itemSize));
	const copy = () => {
		const own = from();
		for (const name of NAMES) {
			const { array, itemSize } = own[name], to = geometry.attributes[name];
			for (let i = 0; i < many; i++) for (let k = 0; k < itemSize; k++) to.array[i * itemSize + k] = array[on[i] * itemSize + k];
			to.needsUpdate = true;
		}
	};
	copy();
	geometry.boundingSphere = strands.geometry.boundingSphere;
	geometry.instanceCount = 0;

	const own = { ...u, hgMap: { value: NO_MAP }, hgAt: { value: new THREE.Vector4(0, 0, 0.18, 0.42) }, hgLook: { value: new THREE.Vector4(0.0034, 0.005, 0.8, 36) }, hgSeen: { value: new THREE.Vector4(10, tier === 'pc' ? 0.5 : 2, 0.5, 0.2) }, hgWas1: { value: new THREE.Matrix4() }, hgWas2: { value: new THREE.Matrix4() }, hgFrom1: { value: new THREE.Vector3() }, hgFrom2: { value: new THREE.Vector3() } };
	const material = new THREE.MeshStandardMaterial({ metalness: 0.35, roughness: 0.3, ...LAID });
	material.userData.neverWet = true;
	material.onBeforeCompile = (/** @type {any} */ s) => {
		Object.assign(s.uniforms, own);
		// (a phone draws straight to the screen: the same glow is thinner there)
		s.vertexShader = `#define HG_WIDE ${tier === 'pc' ? '2.6' : '2.6'}\n` + ('hsGoes' in u ? '#define HS_TWO\n' : '') + (crop ? '#define HS_SLEEK\n' : '') + (tier !== 'pc' ? '#define HS_APART\n' + (crop ? '#define HS_FEW\n' : '') : '') + s.vertexShader
			.replace('#include <common>', () => '#include <common>\nfloat hsF = 0.0;\n' + HELD + MAP_READ + FLAKE)
			.replace('#include <beginnormal_vertex>', 'hgFlake();\nif (hsGone) {\n\tgl_Position = vec4(2.0, 2.0, 2.0, 1.0);\n\treturn;\n}\nvec3 objectNormal = hgN;')
			.replace('#include <begin_vertex>', 'vec3 transformed = hgP;')
			// (as the hair: a shadow is looked up a little off the head)
			.replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\n#if defined( USE_SHADOWMAP ) || NUM_SPOT_LIGHT_COORDS > 0\n\tworldPosition.xyz += normalize(hsN) * (hsForm.y + hsForm.x * 20.0) * (1.0 + hsWet);\n#endif');
		s.fragmentShader = s.fragmentShader
			.replace('#include <common>', '#include <common>\nuniform vec4 hgLook;\nvarying vec3 vFlake;\nvarying vec4 vFlakeAt;')
			// a mirror gives the light's colour first and its own second. Where it sends none it is dark: pale, the many that rest were dandruff
			.replace('#include <color_fragment>', 'float hgR = length(vFlakeAt.xy);\nif (hgR > 1.0) discard;\n' +
				// it is light laid over the hair: its flake, and round a flash a soft glow
				'float hgGlow = min(1.0, vFlakeAt.z);\nfloat hgCore = 1.0 - smoothstep(0.45, 0.85, hgR * vFlakeAt.w);\ndiffuseColor.a = hgCore * hgGlow + ' + (tier === 'pc' ? '0.6 * hgGlow * pow(1.0 - hgR, 3.0)' : '0.75 * hgGlow * pow(1.0 - hgR, 2.0)') + ';\ndiffuseColor.rgb = 0.3 * mix(vFlake, vec3(1.0), 0.1);')
			// over-bright in its middle: a flake is one flat mirror, not the many small ones this light model means
			.replace('#include <lights_fragment_end>', '#include <lights_fragment_end>\nreflectedLight.directSpecular *= 120.0;\nreflectedLight.directSpecular += vFlakeAt.z * hgLook.w * (reflectedLight.directDiffuse + reflectedLight.indirectDiffuse);')
			// the glow has the flake's colour (a phone adds it after the picture's own colour curve: gold came out green), its middle is too bright for one
			.replace('#include <opaque_fragment>', 'outgoingLight = mix(vFlake / max(1e-3, max(vFlake.r, max(vFlake.g, vFlake.b)))' + (tier === 'pc' ? '' : ' * vec3(1.0, 0.7, 0.5)') + ' * min(1.0, max(outgoingLight.r, max(outgoingLight.g, outgoingLight.b))), outgoingLight, hgCore);\n#include <opaque_fragment>')
			// light that is added: the mist takes some of it and adds none of its own
			.replace('#include <fog_fragment>', '#include <fog_fragment>\n#ifdef USE_FOG\n\tgl_FragColor.rgb -= fogColor * fogFactor;\n#endif');
	};
	material.customProgramCacheKey = () => 'hairglitter7' + tier + (crop ? 'crop' : '');
	const mesh = new THREE.Mesh(geometry, material);
	mesh.name = 'hair-glitter';
	mesh.userData.local = true;
	mesh.userData.flash = 36; // how bright a flash is
	mesh.userData.lift = 0.2; // how far before its hair, in heads
	mesh.userData.near = 0.06; // and where nothing tells hair from a hat
	mesh.matrixAutoUpdate = false;
	mesh.frustumCulled = false;
	mesh.raycast = () => {};
	mesh.receiveShadow = true;
	mesh.renderOrder = 0.001; // after the hair, which moves the guides
	/** @type {any} */ (mesh).strandUniforms = own;
	const at = new THREE.Vector3();
	const moments = trail();
	mesh.onBeforeRender = (/** @type {any} */ _r, /** @type {any} */ _s, /** @type {any} */ camera) => {
		const round = u.hsRound.value, far = Math.max(0.05, at.setFromMatrixPosition(camera.matrixWorld).distanceTo(round));
		const high = camera.isOrthographicCamera ? 1e6 : (u.hsTall.value * u.hsView.value.x) / far;
		moments(when(), u.hsMapOf.value, at.setFromMatrixPosition(camera.matrixWorld), own);
		// from afar a flake is a pixel at least: fewer of them, or the head turns white. Short hair has less room for them
		geometry.instanceCount = strands.strandsShown && own.hgAt.value.x > 0.5 ? Math.ceil(many * Math.min(1, room * (1 + 0.5 * u.hsWet.value)) * Math.min(1, high / 260) ** 1.5) : 0;
		// hair marks its pixels for the corner shadows, in alpha (hsMark). A flash deepens that mark, and gets none (n8aoHalfRes.js): added as usual it wiped it off, and was full of dark dots
		const marks = u.hsMark.value < 1;
		Object.assign(material, marks ? { blending: THREE.CustomBlending, blendSrc: THREE.OneMinusDstAlphaFactor, blendDst: THREE.OneFactor, blendEquationAlpha: THREE.ReverseSubtractEquation, blendSrcAlpha: THREE.OneMinusDstAlphaFactor, blendDstAlpha: THREE.OneFactor } : { blending: THREE.AdditiveBlending });
		// only hair has that mark, so a flash adds its light by it: it is drawn well before its hair, which then never cuts it, and does not shine through a hat. Without the mark it stays close
		geometry.setDrawRange(0, marks ? 12 : 6);
		own.hgSeen.value.w = marks ? mesh.userData.lift : mesh.userData.near;
		// softer and wider, never a quick on and off, where flashes are unwanted
		const calm = get(reducedFlash);
		material.roughness = calm ? 0.6 : own.hgAt.value.z;
		own.hgAt.value.w = calm ? -0.3 : 0.42;
		own.hgLook.value.w = mesh.userData.flash * (calm ? 0.3 : 1);
	};
	strands.add(mesh);
	return {
		mesh,
		relock: copy,
		/** @param {{ texture: any, at: number } | null} look @param {number} below how far under the colours' middle its own is */
		wear(look, below) {
			own.hgMap.value = look?.texture ?? NO_MAP;
			own.hgAt.value.x = look ? 1 : 0;
			own.hgAt.value.y = below;
			mesh.visible = !!look;
		},
		dispose() {
			mesh.removeFromParent();
			geometry.dispose();
			material.dispose();
		}
	};
}
