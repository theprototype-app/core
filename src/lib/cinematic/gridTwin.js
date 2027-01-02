// The editor grid in the Cinematic view. The real one (extensions/Grid.svelte, threlte's Grid) is a plane with GLSL the
// WebGPU renderer cannot run. This is the same plane with the same lines in TSL: it fades with the distance, and it
// counts as a hair further away (the real one's polygonOffset), so a floor at the same height hides it. Lines (a
// GridHelper) can do neither: polygonOffset does not apply to them, and they lay over every floor at y = 0.
// It is drawn in the effects' own pass (fxCover.js): in the scene pass its pixels replaced the normals and colours the
// bounced light reads, and every line over a lit surface came out nearly black.
// It reads the real grid's own uniforms at every draw: its settings, its fade and where it follows to stay live.
// @ts-ignore - no bundled three type declarations (project-wide)
import * as THREE from 'three';

/** how many pixels' worth of its own slope the grid counts as further away: polygonOffsetFactor of the real one */
const BACK = 1;

/** @param {any} W three/webgpu @param {any} T three/tsl @param {any} g the real grid's mesh @param {{ layer: number, sceneDepth: any, jitter: any, hairOver: any, waterDepth: any, waterOn: any }} [fx] @returns {any} */
export function createGridTwin(W, T, g, fx) {
	const src = g.material.uniforms;
	const num = (/** @type {string} */ k) => T.uniform(Number(src[k].value)).onRenderUpdate(() => Number(src[k].value)); // true / false as 1 / 0
	const val = (/** @type {string} */ k) => T.uniform(src[k].value).onRenderUpdate(() => src[k].value);
	const sectionThickness = num('sectionThickness');
	// a horizontal plane: the geometry's x and y are the grid's x and z
	const flat = T.positionGeometry.xzy.mul(T.mix(1, num('fadeDistance').add(1), num('infiniteGrid')));
	const world = T.modelWorldMatrix.mul(T.vec4(flat, 1)).xyz.add(val('worldCamProjPosition').sub(val('worldPlanePosition')).mul(num('followCamera')));
	const at = T.modelWorldMatrixInverse.mul(T.vec4(world, 1)).xyz;
	const local = T.varying(at.xz);
	const lines = (/** @type {any} */ size, /** @type {any} */ thickness) => {
		const c = local.div(size);
		const d = T.abs(T.fract(c.sub(0.5)).sub(0.5)).div(T.fwidth(c));
		return T.min(T.min(d.x, d.y).add(1).sub(thickness), 1).oneMinus();
	};
	const cells = lines(num('cellSize'), num('cellThickness')).toVar();
	const sections = lines(num('sectionSize'), sectionThickness).toVar();
	const near = T.min(T.distance(val('fadeOrigin'), T.varying(world)).div(num('fadeDistance')), 1).oneMinus();
	const alpha = cells.add(sections).mul(T.pow(near, num('fadeStrength')));

	const m = new W.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, depthTest: !fx, side: g.material.side });
	m.name = 'cinematic-grid';
	m.fog = false; // nor has the real one
	m.positionNode = at;
	m.colorNode = T.mix(val('cellColor'), val('sectionColor'), T.min(sectionThickness.mul(sections), 1));
	const seen = T.clamp(T.mix(alpha.mul(0.75), alpha, sections), 0, 1);
	if (fx) {
		const clip = T.cameraProjectionMatrix.mul(T.cameraViewMatrix).mul(T.vec4(world, 1));
		const d = T.varying(clip.z).div(T.varying(clip.w)).toVar();
		const back = T.max(T.abs(T.dFdx(d)), T.abs(T.dFdy(d))).mul(BACK).add(1.2e-7);
		// the scene's depth trembles by up to half a pixel for its smoothing: brought back along the grid's own slope, or the
		// lines on a floor at the same height came and went from picture to picture (dFdy counts upwards)
		const ground = fx.sceneDepth.sample(T.screenUV).x.sub(T.dFdx(d).mul(fx.jitter.x).sub(T.dFdy(d).mul(fx.jitter.y)));
		const front = T.select(fx.waterOn.greaterThan(0.5), T.min(ground, fx.waterDepth.sample(T.screenUV).x), ground); // waves are in a pass of their own
		m.opacityNode = T.select(d.add(back).greaterThan(front), T.float(0), seen).mul(fx.hairOver.sample(T.screenUV).a.oneMinus()); // hair stands in front of it
	} else m.opacityNode = seen;

	const twin = new THREE.Mesh(g.geometry, m);
	twin.name = 'cinematic-grid';
	twin.userData.localOnly = true;
	twin.raycast = () => {};
	twin.frustumCulled = false;
	if (fx) twin.layers.set(fx.layer);
	return twin;
}
