// @ts-nocheck
// motion-vs-edits (owner connector feedback, 19 Dec): a playing clip drives ONLY the channels it keys. A clip with
// position / rotation keys used to put the whole captured look (colour, metalness, roughness, glow) back every frame,
// so a recolour while it played reverted on the next frame and set_look still answered "recoloured".
import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { poseAt, normalizeClip, keyedChannelsOf } from '../../src/lib/animationPreview.js';

function box() {
	const mesh = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial({ color: 0x808080, metalness: 0.1, roughness: 0.9 }));
	return mesh;
}
/** the stored base captureBase makes (follows: true); a ghost's base has no follows */
function baseOf(mesh, follows = true) {
	const m = mesh.material;
	return {
		pos: mesh.position.toArray(),
		rot: [mesh.rotation.x, mesh.rotation.y, mesh.rotation.z],
		scale: mesh.scale.toArray(),
		visible: true,
		materials: [{ opacity: m.opacity, transparent: m.transparent, color: [m.color.r, m.color.g, m.color.b], metalness: m.metalness, roughness: m.roughness, emissiveIntensity: m.emissiveIntensity, emissive: m.emissive.getHex() }],
		...(follows ? { follows: true } : {})
	};
}
const moveClip = () =>
	normalizeClip({ name: 'Bob', duration: 1, tracks: [
		{ channel: 'pos.y', keys: [{ t: 0, v: 0 }, { t: 1, v: 1 }] },
		{ channel: 'rot.y', keys: [{ t: 0, v: 0 }, { t: 1, v: 1 }] }
	] });

describe('a clip drives only its keyed channels', () => {
	it('a colour / metalness / roughness / glow edit during a move clip survives the next frames and the base (Stop)', () => {
		const mesh = box();
		const base = baseOf(mesh);
		const clip = moveClip();
		poseAt(mesh, clip, 0.25, base);
		mesh.material.color.set('#ff0000');
		mesh.material.metalness = 0.8;
		mesh.material.roughness = 0.2;
		mesh.material.emissive.set('#00ff00');
		mesh.material.emissiveIntensity = 2;
		poseAt(mesh, clip, 0.5, base);
		poseAt(mesh, clip, 0.75, base);
		expect('#' + mesh.material.color.getHexString()).toBe('#ff0000');
		expect(mesh.material.metalness).toBeCloseTo(0.8);
		expect(mesh.material.roughness).toBeCloseTo(0.2);
		expect('#' + mesh.material.emissive.getHexString()).toBe('#00ff00');
		expect(mesh.material.emissiveIntensity).toBeCloseTo(2);
		expect(mesh.position.y).toBeCloseTo(0.75);
		// Stop restores the base: it now holds the edit, not the look from when Play began
		expect(base.materials[0].metalness).toBeCloseTo(0.8);
		expect(new THREE.Color().setRGB(...base.materials[0].color).getHexString()).toBe('ff0000');
	});

	it('an unkeyed transform edit (scale, rotation.x) stays; keyed rotation.y is still the clip', () => {
		const mesh = box();
		const base = baseOf(mesh);
		const clip = moveClip();
		poseAt(mesh, clip, 0.25, base);
		mesh.scale.set(2, 2, 2);
		mesh.rotation.x = 0.3;
		mesh.rotation.y = 3; // keyed: the clip wins
		poseAt(mesh, clip, 0.5, base);
		expect(mesh.scale.x).toBeCloseTo(2);
		expect(mesh.rotation.x).toBeCloseTo(0.3);
		expect(mesh.rotation.y).toBeCloseTo(0.5);
	});

	it('a clip that keys colour still drives it', () => {
		const mesh = box();
		const base = baseOf(mesh);
		const clip = normalizeClip({ name: 'Flash', duration: 1, tracks: [
			{ channel: 'color.r', keys: [{ t: 0, v: 0 }, { t: 1, v: 0 }] },
			{ channel: 'color.g', keys: [{ t: 0, v: 0 }, { t: 1, v: 0 }] },
			{ channel: 'color.b', keys: [{ t: 0, v: 1 }, { t: 1, v: 1 }] }
		] });
		expect([...keyedChannelsOf(clip)].sort()).toEqual(['color.b', 'color.g', 'color.r']);
		poseAt(mesh, clip, 0.2, base);
		mesh.material.color.set('#ff0000');
		poseAt(mesh, clip, 0.4, base);
		expect('#' + mesh.material.color.getHexString()).toBe('#0000ff');
	});

	it('a channel whose track was just removed goes back to the base, it does not become it', () => {
		const mesh = box();
		const base = baseOf(mesh);
		const clip = normalizeClip({ name: 'Fade', duration: 1, tracks: [{ channel: 'metalness', keys: [{ t: 0, v: 1 }, { t: 1, v: 1 }] }] });
		poseAt(mesh, clip, 0.5, base);
		expect(mesh.material.metalness).toBeCloseTo(1);
		poseAt(mesh, { ...clip, tracks: [] }, 0.5, base);
		expect(mesh.material.metalness).toBeCloseTo(0.1);
	});

	it('a ghost base (no follows) keeps the old absolute reset', () => {
		const mesh = box();
		const base = baseOf(mesh, false);
		poseAt(mesh, moveClip(), 0.25, base);
		mesh.material.color.set('#ff0000');
		poseAt(mesh, moveClip(), 0.5, base);
		expect('#' + mesh.material.color.getHexString()).toBe('#808080');
	});
});
