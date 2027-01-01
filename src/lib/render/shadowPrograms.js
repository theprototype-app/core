// prepare-at-once: THE SHADOW PASS HAS PROGRAMS OF ITS OWN, and they too hold how many lights there are. A light whose
// shadow is switched on (a point light's: other programs than the sun's) had them made in its first picture, those of
// hair and fur the longest. What three's WebGLShadowMap would draw a caster with (getDepthMaterial) is stood in for
// here, so render/warm.js can make the same programs beside the drawing. Lazy, with lightArrival.js.
import * as THREE from 'three';

/** what three draws a shadow with, by the side of the material @type {Record<number, any>} */
const SIDE = { [THREE.FrontSide]: THREE.BackSide, [THREE.BackSide]: THREE.FrontSide, [THREE.DoubleSide]: THREE.DoubleSide };

/** stand-ins of the set the pictures have: three drops a program nobody holds, and a map may be drawn again much later @type {any[]} */
let held = [];

/**
 * The casters of `scene` as the shadow pass draws them, for the lights `scene` has right now.
 * @param {any} scene @param {any} [root] only those in here
 * @returns {{ object: any, scene: any, hold: () => void, drop: () => void } | null} null = no light casts a shadow
 */
export function shadowCasters(scene, root = scene) {
	let [point, other] = [false, false];
	scene.traverseVisible((/** @type {any} */ o) => {
		if (o.isLight && o.castShadow) o.isPointLight ? (point = true) : (other = true);
	});
	if (!point && !other) return null;
	/** @type {any[]} */
	const made = [];
	/** @type {any[]} */
	const parts = [];
	/** one stand-in a material and kind @type {Map<any, any>[]} */
	const known = [new Map(), new Map()];
	const as = (/** @type {any} */ m, /** @type {any} */ own, /** @type {number} */ kind) => {
		let d = own ?? known[kind].get(m);
		if (!d) {
			d = kind ? new THREE.MeshDistanceMaterial() : new THREE.MeshDepthMaterial();
			known[kind].set(m, d);
			made.push(d);
		}
		// (three writes the same into it before each draw)
		d.wireframe = m.wireframe;
		d.side = m.shadowSide ?? SIDE[m.side];
		d.alphaMap = m.alphaMap;
		d.alphaTest = m.alphaToCoverage === true ? 0.5 : m.alphaTest;
		d.map = m.map;
		for (const key of ['displacementMap', 'displacementScale', 'displacementBias']) d[key] = m[key];
		return d;
	};
	root.traverseVisible((/** @type {any} */ o) => {
		if (!o.castShadow || !(o.isMesh || o.isLine || o.isPoints) || !o.material) return;
		for (const m of new Set([o.material].flat())) {
			if (!m?.visible) continue;
			for (const kind of [other ? 0 : -1, point ? 1 : -1])
				if (kind >= 0) parts.push(Object.create(o, { material: { value: as(m, kind ? o.customDistanceMaterial : o.customDepthMaterial, kind) }, children: { value: [] } }));
		}
	});
	// the shadow pass knows no fog, backdrop or environment
	const bare = Object.create(scene, { fog: { value: null }, background: { value: null }, environment: { value: null } });
	const drop = (/** @type {any[]} */ list) => list.forEach((m) => m.dispose());
	return {
		object: { traverse: (/** @type {(o: any) => void} */ f) => parts.forEach(f) },
		scene: bare,
		/** the pictures have this set now: its stand-ins stay, those of the set before go */
		hold() {
			const before = held;
			held = made;
			drop(before);
		},
		drop: () => drop(made)
	};
}

/** stands in for a shadow map: a program is made for what kind of target it draws into @type {any} */
let mapLike = null;
export const shadowTarget = () => (mapLike ??= new THREE.WebGLRenderTarget(1, 1));

/** The shadow programs of something that is not in the scene yet and has depth materials of its own (a new coat of fur), made beside the drawing.
 * @param {typeof import('./warm.js').warmPrograms} warm @param {any} renderer @param {any} root @param {any} camera @param {any} scene @param {number} timeoutMs */
export async function warmShadows(warm, renderer, root, camera, scene, timeoutMs) {
	const casters = renderer.shadowMap?.enabled ? shadowCasters(scene, root) : null;
	if (!casters) return;
	await warm(renderer, casters.object, camera, casters.scene, { timeoutMs, target: shadowTarget() });
	casters.drop(); // stand-ins for parts without their own: three makes those materials itself
}
