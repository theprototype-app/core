// screenshot {shading: "studio"}: the subject in neutral light, whatever the scene's own is. For this ONE synchronous
// render the scene's lights, sky, fog and environment are set aside and a plain studio stands in their place (soft
// light from all round, a key, a fill, a light grey backdrop); then all of it is put back. Nobody's view changes.
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';

/**
 * Made BEFORE the frame (it renders the reflections); `stage()` sets the studio up and answers what puts the scene back.
 * @param {any} renderer @param {any} scene @param {any} camera the shot's own camera: the key light comes from over its shoulder
 */
export function studioLight(renderer, scene, camera) {
	/** @type {any} */
	let room = null;
	/** @type {any} */
	let env = null;
	try {
		if (renderer.isWebGLRenderer) {
			const pmrem = new THREE.PMREMGenerator(renderer);
			room = new RoomEnvironment();
			env = pmrem.fromScene(room, 0.04);
			pmrem.dispose();
		}
	} catch {
		env = null; // lights alone then
	}
	const rig = new THREE.Group();
	rig.name = 'studio-light';
	const key = new THREE.DirectionalLight(0xffffff, env ? 1.6 : 2.4), fill = new THREE.DirectionalLight(0xffffff, env ? 0.35 : 0.8);
	const sky = new THREE.HemisphereLight(0xffffff, 0xb8b8b8, env ? 0.25 : 1.2);
	const right = new THREE.Vector3(), up = new THREE.Vector3(), back = new THREE.Vector3();
	camera.updateMatrixWorld(true);
	camera.matrixWorld.extractBasis(right, up, back);
	key.position.copy(back).addScaledVector(right, 0.8).add(new THREE.Vector3(0, 1.2, 0));
	fill.position.copy(back).addScaledVector(right, -1.4).add(new THREE.Vector3(0, 0.3, 0));
	for (const l of [key, fill]) rig.add(l, l.target);
	rig.add(sky);
	return {
		stage() {
			const before = { background: scene.background, environment: scene.environment, fog: scene.fog, blur: scene.backgroundBlurriness, intensity: scene.environmentIntensity, override: scene.backgroundIntensity };
			/** @type {any[]} */
			const off = [];
			scene.traverse((/** @type {any} */ o) => {
				if (o.isLight && o.visible) off.push(o);
			});
			const back = () => {
				scene.remove(rig);
				for (const l of off) l.visible = true;
				scene.background = before.background;
				scene.backgroundIntensity = before.override;
				scene.environment = before.environment;
				scene.environmentIntensity = before.intensity;
				scene.fog = before.fog;
			};
			for (const l of off) l.visible = false;
			scene.background = new THREE.Color(0xc9ccd1);
			scene.backgroundIntensity = 1;
			scene.fog = null;
			if (env) {
				scene.environment = env.texture;
				scene.environmentIntensity = 0.75;
			}
			scene.add(rig);
			rig.updateMatrixWorld(true);
			return back;
		},
		dispose() {
			env?.dispose();
			room?.dispose?.();
			key.dispose();
			fill.dispose();
			sky.dispose();
		}
	};
}
