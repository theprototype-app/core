// A flat see-through material seen from both sides is drawn ONCE (forceSinglePass). Without the flag three.js draws
// it back then front and looks its program up again both times, every frame and for each eye: a VR panel has up to 40.
import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import * as THREE from 'three';
import { overlayPanel } from '../../src/lib/vr/vrPanelOverlay.js';

const VR = 'src/components/play/';
const FLAT = [
	...readdirSync(VR).filter((f) => /^VR.*\.svelte$/.test(f)).map((f) => VR + f),
	...['play/AvatarRig', 'AnnotationPins', 'PingMarkers', 'UnderlayLayer'].map((f) => `src/components/${f}.svelte`),
	...['agentPanelsVR', 'avatars/riggedAvatar', 'colliderHelpers', 'meshBisectGesture', 'meshPaint', 'proportionalRing', 'scatterEdit', 'terrainSculpt', 'tours/vrPanel', 'vector/vectorVR', 'vr/assetBrowser', 'vr/dollhouse', 'vr/handInput', 'vr/locomotion', 'vr/logicPanel', 'vr/pointer', 'vr/vrCurves', 'vr/vrGamePanel'].map((f) => `src/lib/${f}.js`)
];

/** every see-through two-sided basic material written in a file; braces are counted, an attribute may hold `${a > b}` @param {string} text */
function materials(text) {
	const out = [];
	for (const m of text.matchAll(/<T\.MeshBasicMaterial\b|new (?:THREE\.)?MeshBasicMaterial\(/g)) {
		const end = m[0][0] === '<' ? '>' : ')';
		let i = m.index + m[0].length, depth = 0;
		for (; i < text.length && !(depth === 0 && text[i] === end); i++) depth += text[i] === '{' ? 1 : text[i] === '}' ? -1 : 0;
		const own = text.slice(m.index, i + 1);
		if (/DoubleSide/.test(own) && /\btransparent\b/.test(own)) out.push(own);
	}
	return out;
}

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

	it('a solid panel part lifted over the scene is drawn once too', () => {
		const solid = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }), own = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.5, side: THREE.DoubleSide });
		const root = new THREE.Group().add(new THREE.Mesh(new THREE.PlaneGeometry(), solid), new THREE.Mesh(new THREE.SphereGeometry(), own));
		overlayPanel(root);
		expect([solid.transparent, solid.forceSinglePass]).toEqual([true, true]);
		expect(own.forceSinglePass).toBe(false); // what was see-through before says it itself
	});

	it('closed shapes keep both passes, their back has to come first', () => {
		for (const file of ['src/lib/colliderEdit.js', 'src/lib/vr/tools.js']) expect(readFileSync(file, 'utf8')).not.toMatch(/forceSinglePass/);
	});
});
