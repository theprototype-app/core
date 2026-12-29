// @ts-nocheck
// A save parks the light nodes (authored values in, the driven ones back after). A frame that ran while the save held
// them made the record and the light disagree: the driven value was then read as the maker's own setting, and the next
// save wrote it into the scene (a lamp that was off stayed dark for good).
import { describe, it, expect, beforeEach } from 'vitest';
import * as THREE from 'three';
import { applyLightIntensity, applyLightCycle, pruneLightNodes, resetLightNodes } from '../../src/lib/motion/lightNodes.js';
import { runParkHooks, runPoseParks, runLookParks, heldPoseNodes } from '../../src/lib/parkHooks.js';
import { freezeHeld } from '../../src/lib/exportView.js';

const lamp = () => {
	const g = new THREE.Group();
	const light = new THREE.PointLight(0xffffff, 3);
	const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.1), new THREE.MeshStandardMaterial({ emissive: 0xffeeaa, emissiveIntensity: 2 }));
	g.add(light, bulb);
	return { g, light, bulb };
};
/** what a save would write: the values while parked */
const saved = (light, bulb) => {
	const back = runParkHooks();
	const out = { intensity: light.intensity, color: light.color.getHex(), glow: bulb.material.emissiveIntensity, glowColor: bulb.material.emissive.getHex() };
	back();
	return out;
};
const AUTHORED = { intensity: 3, color: 0xffffff, glow: 2, glowColor: 0xffeeaa };

describe('light nodes and a save', () => {
	beforeEach(() => resetLightNodes());

	it('premise: a save gets the maker\'s values, the driven ones are back after it', () => {
		const { g, light, bulb } = lamp();
		applyLightIntensity(g, { level: 0, fade: 0 }, 1, 'n|a');
		expect(light.intensity).toBe(0);
		expect(saved(light, bulb)).toEqual(AUTHORED);
		expect(light.intensity).toBe(0);
		expect(bulb.material.emissiveIntensity).toBe(0);
	});

	it('brightness: a frame that writes a new level while the save holds the lamp does not become the stored brightness', () => {
		const { g, light, bulb } = lamp();
		applyLightIntensity(g, { level: 0, fade: 0 }, 1, 'n|a'); // the lamp is off in Play
		const back = runParkHooks(); // a save begins
		expect(light.intensity).toBe(3);
		applyLightIntensity(g, { level: 1, fade: 0 }, 2, 'n|a'); // a frame in between: the lamp goes on
		back(); // the save ends
		applyLightIntensity(g, { level: 0, fade: 0 }, 3, 'n|a'); // off again
		expect(light.intensity).toBe(0);
		expect(saved(light, bulb)).toEqual(AUTHORED); // the NEXT save still writes 3 and 2, not 0
		applyLightIntensity(g, { level: 1, fade: 0 }, 4, 'n|a');
		expect(light.intensity).toBe(3); // and the lamp can still go on
		expect(bulb.material.emissiveIntensity).toBe(2);
		pruneLightNodes(new Set());
		expect(light.intensity).toBe(3);
	});

	it('colour: the same for a colour cycle, light and glowing material', () => {
		const { g, light, bulb } = lamp();
		const cycle = { mode: 'list', colors: '#ff0000, #0000ff', period: 2, step: true };
		applyLightCycle(g, cycle, 0.1, 'n|c');
		expect(light.color.getHex()).toBe(0xff0000);
		const back = runParkHooks();
		expect(light.color.getHex()).toBe(0xffffff);
		applyLightCycle(g, cycle, 1.1, 'n|c'); // a frame in between: the next colour
		back();
		applyLightCycle(g, cycle, 1.2, 'n|c');
		expect(light.color.getHex()).toBe(0x0000ff);
		expect(saved(light, bulb)).toEqual(AUTHORED);
		pruneLightNodes(new Set());
		expect(light.color.getHex()).toBe(0xffffff);
		expect(bulb.material.emissive.getHex()).toBe(0xffeeaa);
	});

	it('a node that stops while the save holds the lamp leaves the maker\'s values, not the driven ones', () => {
		const { g, light, bulb } = lamp();
		applyLightIntensity(g, { level: 0, fade: 0 }, 1, 'n|a');
		const back = runParkHooks();
		pruneLightNodes(new Set()); // the node is gone (Play stopped) while the save runs
		back();
		expect(light.intensity).toBe(3);
		expect(bulb.material.emissiveIntensity).toBe(2);
		expect(saved(light, bulb)).toEqual(AUTHORED);
	});

	it('an edit made while driven is still taken as the maker\'s value after a save', () => {
		const { g, light, bulb } = lamp();
		applyLightIntensity(g, { level: 0.5, fade: 0 }, 1, 'n|a');
		expect(saved(light, bulb)).toEqual(AUTHORED);
		light.intensity = 8; // the slider
		applyLightIntensity(g, { level: 0.5, fade: 0 }, 2, 'n|a');
		expect(light.intensity).toBe(4);
		expect(saved(light, bulb).intensity).toBe(8);
	});

	const now = (light, bulb) => ({ intensity: light.intensity, color: light.color.getHex(), glow: bulb.material.emissiveIntensity, glowColor: bulb.material.emissive.getHex() });

	it('a long save: frames that run while it holds the lamp write nothing, and the lamp goes on where the node is', () => {
		const { g, light, bulb } = lamp();
		const cycle = { mode: 'list', colors: '#ff0000, #0000ff', period: 2, step: true };
		applyLightIntensity(g, { level: 0.5, fade: 0 }, 0.1, 'n|a');
		applyLightCycle(g, cycle, 0.1, 'n|c');
		const back = runParkHooks();
		for (const t of [0.5, 1.1, 1.5]) {
			applyLightIntensity(g, { level: 0, fade: 0 }, t, 'n|a');
			applyLightCycle(g, cycle, t, 'n|c');
			pruneLightNodes(new Set(['n|a', 'n|c']));
			expect(now(light, bulb)).toEqual(AUTHORED); // the writer may read it after any of them
		}
		const inner = runParkHooks(); // an undo step taken meanwhile
		inner();
		applyLightIntensity(g, { level: 0, fade: 0 }, 1.6, 'n|a');
		expect(now(light, bulb)).toEqual(AUTHORED);
		back();
		expect(light.intensity).toBe(1.5); // as it was drawn before the save
		applyLightIntensity(g, { level: 0, fade: 0 }, 1.7, 'n|a');
		applyLightCycle(g, cycle, 1.7, 'n|c');
		expect(now(light, bulb)).toEqual({ intensity: 0, color: 0x0000ff, glow: 0, glowColor: 0x0000ff });
		expect(saved(light, bulb)).toEqual(AUTHORED);
	});

	it('a node that starts while a save runs waits for it too', () => {
		const { g, light, bulb } = lamp();
		const back = runParkHooks();
		applyLightIntensity(g, { level: 0, fade: 0 }, 1, 'n|a');
		expect(now(light, bulb)).toEqual(AUTHORED);
		back();
		applyLightIntensity(g, { level: 0, fade: 0 }, 2, 'n|a');
		expect(light.intensity).toBe(0);
		expect(saved(light, bulb)).toEqual(AUTHORED);
	});

	it('an edit made while a save holds the lamp is kept, driven on or stopped meanwhile', () => {
		for (const stops of [false, true]) {
			const { g, light, bulb } = lamp();
			applyLightIntensity(g, { level: 0.5, fade: 0 }, 1, 'n|a');
			const back = runParkHooks();
			light.intensity = 8;
			light.color.setHex(0x00ff00);
			if (stops) pruneLightNodes(new Set());
			else applyLightIntensity(g, { level: 0.5, fade: 0 }, 2, 'n|a');
			back();
			if (!stops) {
				applyLightIntensity(g, { level: 0.5, fade: 0 }, 3, 'n|a');
				expect(light.intensity).toBe(4);
			}
			expect(saved(light, bulb)).toEqual({ ...AUTHORED, intensity: 8, color: 0x00ff00 });
			resetLightNodes();
			expect(light.intensity).toBe(8);
		}
	});

	it('the autosave copies the look and lets go at once: the lamp moves on, the copy does not', () => {
		const { g, light, bulb } = lamp();
		applyLightIntensity(g, { level: 0, fade: 0 }, 1, 'n|a');
		const poses = runPoseParks();
		const looks = runLookParks();
		expect(heldPoseNodes()).toEqual(expect.arrayContaining([light, bulb]));
		const frozen = freezeHeld(g, heldPoseNodes(), new Map()).looks.get(bulb.material);
		poses(); // autosave: restore.poses(), the write goes on
		expect(light.intensity).toBe(0); // no flash of the authored lamp
		applyLightIntensity(g, { level: 0.5, fade: 0 }, 2, 'n|a');
		expect(bulb.material.emissiveIntensity).toBe(1);
		expect(frozen.emissiveIntensity).toBe(2);
		looks();
		expect(saved(light, bulb)).toEqual(AUTHORED);
	});
});
