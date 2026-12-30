// A flat see-through material seen from both sides is drawn ONCE (forceSinglePass). Without the flag three.js draws
// it back then front and looks its program up again both times, every frame and for each eye: a VR panel has up to 40.
import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';

const VR = 'src/components/play/';
const FLAT = [
	...readdirSync(VR).filter((f) => /^VR.*\.svelte$/.test(f)).map((f) => VR + f),
	...['play/AvatarRig', 'AnnotationPins', 'PingMarkers', 'UnderlayLayer'].map((f) => `src/components/${f}.svelte`),
	...['agentPanelsVR', 'avatars/riggedAvatar', 'colliderHelpers', 'meshBisectGesture', 'meshPaint', 'proportionalRing', 'scatterEdit', 'terrainSculpt', 'tours/vrPanel', 'vector/vectorVR', 'vr/assetBrowser', 'vr/dollhouse', 'vr/handInput', 'vr/locomotion', 'vr/logicPanel', 'vr/pointer', 'vr/vrCurves', 'vr/vrGamePanel'].map((f) => `src/lib/${f}.js`)
];

/** every see-through two-sided basic material written in a file @param {string} text */
const materials = (text) =>
	[...text.matchAll(/<T\.MeshBasicMaterial\b(?:[^>{]|\{[^}]*\})*>|new (?:THREE\.)?MeshBasicMaterial\(\{[\s\S]*?\}\)/g)]
		.map((m) => m[0])
		.filter((m) => /DoubleSide/.test(m) && /\btransparent\b/.test(m));

describe('flat see-through materials', () => {
	it('are drawn in one pass', () => {
		let seen = 0;
		const twice = [];
		for (const file of FLAT) {
			const text = readFileSync(file, 'utf8');
			for (const m of materials(text)) {
				seen++;
				// the game panel sets it on the material after making it
				if (!/forceSinglePass/.test(m) && !/\.forceSinglePass = true/.test(text)) twice.push(`${file}: ${m.slice(0, 90)}`);
			}
		}
		expect(seen).toBeGreaterThan(65);
		expect(twice).toEqual([]);
	});

	it('closed shapes keep both passes, their back has to come first', () => {
		for (const file of ['src/lib/colliderEdit.js', 'src/lib/vr/tools.js']) expect(readFileSync(file, 'utf8')).not.toMatch(/forceSinglePass/);
	});
});
