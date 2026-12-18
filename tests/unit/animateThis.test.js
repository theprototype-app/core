// @ts-nocheck: three objects and fixture stubs read as plain data
// AA2 "Animate this": an Inspector value keyed at the playhead (keyChannelsNow), the field menu item, and the
// Animation window focus it leaves behind.
import { describe, it, expect, beforeEach } from 'vitest';
import * as THREE from 'three';
import { get } from 'svelte/store';
import { objectsGroup } from '../../src/stores/sceneStore';
import { animations, activeClip, keyChannelsNow, animFocus, addTrack, sampleTrack } from '../../src/lib/animationPreview.js';
import { itemsFor } from '../../src/lib/fieldMenu.js';

/** @returns {THREE.Mesh} */
function boxInScene() {
	const group = new THREE.Group();
	const box = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial({ color: 0xff0000, roughness: 0.5 }));
	group.add(box);
	objectsGroup.set(group);
	return box;
}

describe('keyChannelsNow', () => {
	beforeEach(() => {
		animations.set({});
		animFocus.set(null);
	});

	it('keys a channel with no track as ONE key at the playhead holding the value now, and focuses it', () => {
		const box = boxInScene();
		box.rotation.y = 0.7;
		const id = keyChannelsNow(box.uuid, ['rot.y'], 1.5);
		expect(id).toBeTruthy();
		const track = activeClip(box.uuid).tracks.find((t) => t.id === id);
		expect(track.channel).toBe('rot.y');
		expect(track.keys.map((k) => [k.t, k.v])).toEqual([[1.5, 0.7]]);
		expect(get(animFocus)).toEqual({ uuid: box.uuid, trackId: id });
	});

	it('adds a key to an existing track and replaces one at the same time', () => {
		const box = boxInScene();
		box.material.roughness = 0.2;
		const id = keyChannelsNow(box.uuid, ['roughness'], 0);
		box.material.roughness = 0.9;
		expect(keyChannelsNow(box.uuid, ['roughness'], 2)).toBe(id);
		box.material.roughness = 0.6;
		keyChannelsNow(box.uuid, ['roughness'], 2);
		const track = activeClip(box.uuid).tracks.find((t) => t.id === id);
		expect(track.keys.map((k) => [k.t, k.v])).toEqual([[0, 0.2], [2, 0.6]]);
		expect(sampleTrack(track, 2)).toBeCloseTo(0.6, 6);
	});

	it('writes a position key relative to the first key (no doubled movement)', () => {
		const box = boxInScene();
		box.position.x = 3;
		const id = addTrack(box.uuid, 'pos.x', box); // the demo track: first key = 3 at 0
		const anchor = activeClip(box.uuid).tracks.find((t) => t.id === id).keys[0].v;
		box.position.x = 5; // an unposed object: where it stands is its base
		keyChannelsNow(box.uuid, ['pos.x'], 1);
		const key = activeClip(box.uuid).tracks.find((t) => t.id === id).keys.find((k) => k.t === 1);
		// an unposed object stands on its base, so the key at 1 s says "no offset from the first key"
		expect(key.v).toBeCloseTo(anchor, 9);
	});

	it('skips channels the object does not have and keys nothing when none is left', () => {
		const box = boxInScene();
		expect(keyChannelsNow(box.uuid, ['light.intensity'], 1)).toBeNull();
		expect(get(animations)[box.uuid]).toBeUndefined();
		expect(keyChannelsNow('no-such-uuid', ['pos.x'], 1)).toBeNull();
	});

	it('keys three channels (a colour) as one gesture with the first as the focus', () => {
		const box = boxInScene();
		const id = keyChannelsNow(box.uuid, ['color.r', 'color.g', 'color.b'], 0.5);
		const tracks = activeClip(box.uuid).tracks;
		expect(tracks.map((t) => t.channel)).toEqual(['color.r', 'color.g', 'color.b']);
		expect(tracks[0].id).toBe(id);
		expect(tracks[0].keys[0].v).toBeCloseTo(box.material.color.r, 9);
	});
});

describe('the field menu item', () => {
	// itemsFor checks `target instanceof Element`; node has no DOM
	if (typeof globalThis.Element === 'undefined') globalThis.Element = class {};
	const node = /** @type {any} */ ({ querySelectorAll: () => [] });

	it('a row with animate gets "Animate this"; one without does not', () => {
		const calls = [];
		const spec = { kind: 'number', name: 'Roughness', get: () => 1, set: () => {}, animate: (/** @type {any} */ a) => calls.push(a) };
		const items = itemsFor(node, spec, null);
		const item = items.find((i) => i.label === 'Animate this');
		expect(item).toBeTruthy();
		item.action();
		expect(calls).toEqual([undefined]);
		const { animate: _a, ...plain } = spec;
		expect(itemsFor(node, plain, null).some((i) => i.label === 'Animate this')).toBe(false);
	});
});
