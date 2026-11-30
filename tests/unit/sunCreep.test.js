// mac-sun-creep: a sun shadow fitted to the VIEW follows it in texel steps, so a slow creep of the camera moves no
// matrix (and render/shadowUpdates.js redraws no map) until it crosses a texel; a real move still does.
//   · 106 Far: three's SunLightShadow cascades + snapCascades (src/lib/shadows/shadowLevels.js)
//   · 46-media: the budgeted directional shadow (fitShadowAround, src/lib/shadowBudget.js), snapped since 46
import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
// @ts-expect-error — @types/three has no declaration for the r186 SunLightShadow addon yet
import { SunLightShadow } from 'three/addons/lights/SunLightShadow.js';
import { snapCascades, CASCADE_DEPTH_STEP } from '../../src/lib/shadows/shadowLevels.js';
import { fitShadowAround } from '../../src/lib/shadowBudget.js';

function sunRig() {
	const light = new THREE.DirectionalLight();
	light.position.set(12, 30, 8);
	light.updateMatrixWorld();
	const s = /** @type {any} */ (new SunLightShadow());
	s.mapSize.set(2048, 2048);
	s.camera.far = 150;
	const view = new THREE.PerspectiveCamera(70, 16 / 9, 0.1, 1000);
	view.position.set(-3, 2.0249, 10.4);
	view.lookAt(0, 1.5, 0);
	view.updateMatrixWorld();
	return { light, s, view };
}

/** the matrices three draws a cascade with, as one string */
function key(/** @type {any} */ s) {
	const out = [];
	for (let i = 0; i < s._cameras.length; i++) {
		const c = s._cameras[i];
		out.push(...c.projectionMatrix.elements, ...c.matrixWorld.elements, ...s._matrices[i].elements);
	}
	return out.join(',');
}

/** three's own fit, then ours @param {any} rig */
function fit({ light, s, view }, snap = true) {
	SunLightShadow.prototype.updateMatrices.call(s, light, view);
	if (snap) snapCascades(s);
	return key(s);
}

/** a cascade's box in the light's frame: [x0, x1, y0, y1, zTop, zBottom] */
function box(/** @type {any} */ c) {
	const e = c.matrixWorld.elements;
	const ax = new THREE.Vector3(e[0], e[1], e[2]);
	const ay = new THREE.Vector3(e[4], e[5], e[6]);
	const az = new THREE.Vector3(e[8], e[9], e[10]);
	const p = c.position;
	const x = p.dot(ax);
	const y = p.dot(ay);
	const z = p.dot(az);
	return [x + c.left, x + c.right, y + c.bottom, y + c.top, z - c.near, z - c.far];
}

describe('106 Far: the cascades follow the view in steps', () => {
	it('a 0.1 mm-a-frame creep (the Tavern Play camera) moves the matrices on a handful of frames, not on every one', () => {
		const rig = sunRig();
		const keys = new Set();
		const raw = new Set();
		for (let f = 0; f < 150; f++) {
			rig.view.position.y += 0.0001;
			rig.view.position.x += 0.000001;
			rig.view.updateMatrixWorld();
			raw.add(fit(rig, false));
			keys.add(fit(rig));
		}
		// three alone: every frame is a new fit
		expect(raw.size).toBe(150);
		// stepped: 15 mm of creep crosses at most a texel or a depth step or two
		expect(keys.size).toBeLessThanOrEqual(3);
	});

	it('the same view fits to the same bits (the scheduler compares them exactly)', () => {
		const rig = sunRig();
		expect(fit(rig)).toBe(fit(rig));
	});

	it('a real move (a step of 30 cm) still moves them', () => {
		const rig = sunRig();
		const before = fit(rig);
		rig.view.position.x += 0.3;
		rig.view.updateMatrixWorld();
		expect(fit(rig)).not.toBe(before);
	});

	it('the stepped box holds everything three fitted: as wide, its top as high, its bottom as deep', () => {
		const rig = sunRig();
		for (const dy of [0, 0.37, 1.91, 4.2]) {
			rig.view.position.y = 2 + dy;
			rig.view.position.x = -3 + dy * 1.3;
			rig.view.updateMatrixWorld();
			SunLightShadow.prototype.updateMatrices.call(rig.s, rig.light, rig.view);
			const three = rig.s._cameras.map(box);
			snapCascades(rig.s);
			const ours = rig.s._cameras.map(box);
			for (let i = 0; i < three.length; i++) {
				const [a, b] = [three[i], ours[i]];
				expect(b[0]).toBeLessThanOrEqual(a[0] + 1e-9);
				expect(b[1]).toBeGreaterThanOrEqual(a[1] - 1e-9);
				expect(b[2]).toBeLessThanOrEqual(a[2] + 1e-9);
				expect(b[3]).toBeGreaterThanOrEqual(a[3] - 1e-9);
				expect(b[4]).toBeGreaterThanOrEqual(a[4] - 1e-9);
				expect(b[5]).toBeLessThanOrEqual(a[5] + 1e-9);
				// and not much more: one depth step each way, a couple of texels across
				expect(b[4] - a[4]).toBeLessThanOrEqual(CASCADE_DEPTH_STEP + 1e-9);
				expect(a[5] - b[5]).toBeLessThanOrEqual(2 * CASCADE_DEPTH_STEP + 1e-9);
				expect((b[1] - b[0]) / (a[1] - a[0])).toBeLessThan(1.002);
			}
		}
	});
});

describe('46-media: the budgeted directional shadow was already stepped', () => {
	it('a sub-texel creep keeps its projection; a texel-sized move changes it', () => {
		const light = new THREE.DirectionalLight();
		light.position.set(10, 20, 5);
		light.updateMatrixWorld();
		light.target.updateMatrixWorld();
		const sh = /** @type {any} */ (light.shadow);
		sh.mapSize.set(2048, 2048);
		sh.updateMatrices(light);
		const viewer = new THREE.Vector3(-3, 2.0249, 10.4);
		const keys = new Set();
		for (let f = 0; f < 150; f++) {
			viewer.y += 0.0001;
			fitShadowAround(sh, viewer, 40);
			keys.add(sh.camera.projectionMatrix.elements.join(','));
		}
		expect(keys.size).toBeLessThanOrEqual(2);
		const before = sh.camera.projectionMatrix.elements.join(',');
		viewer.x += 0.3;
		fitShadowAround(sh, viewer, 40);
		expect(sh.camera.projectionMatrix.elements.join(',')).not.toBe(before);
	});
});
