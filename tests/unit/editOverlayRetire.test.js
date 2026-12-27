// @ts-nocheck: bare three objects stand in for an edit session
// A save parks the edit wire and puts it back when it is done. A wire replaced (or closed) in between must stay gone.
import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { parkEditOverlays, retireEditOverlay, editOverlaysParked } from '../../src/lib/editOverlays.js';

const wire = () => { const w = new THREE.LineSegments(); w.name = 'edit-overlay'; return w; };
const setup = () => { const root = new THREE.Group(); const box = new THREE.Mesh(); root.add(box); const old = wire(); box.add(old); return { root, box, old }; };

describe('an edit wire retired during a save', () => {
	it('a wire nobody touched comes back', () => {
		const { root, box, old } = setup();
		const restore = parkEditOverlays(root);
		expect(box.children).toEqual([]);
		restore();
		expect(box.children).toEqual([old]);
	});
	it('a wire replaced during the save leaves only the new one', () => {
		const { root, box, old } = setup();
		const restore = parkEditOverlays(root);
		retireEditOverlay(old);
		const next = wire();
		box.add(next);
		restore();
		expect(box.children).toEqual([next]);
		expect(editOverlaysParked()).toBe(false);
	});
	it('a session closed during the save leaves no wire on the object', () => {
		const { root, box, old } = setup();
		const restore = parkEditOverlays(root);
		retireEditOverlay(old);
		restore();
		expect(box.children).toEqual([]);
	});
});
