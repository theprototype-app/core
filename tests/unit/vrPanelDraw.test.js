import { expect, it } from 'vitest';
import * as THREE from 'three';
import { drawAsOne } from '../../src/lib/vr/panelDraw.js';

/** an icon's picture as icons.js makes it, without a browser */
function icon() {
	const map = new THREE.CanvasTexture(/** @type {any} */ ({ width: 128, height: 128, getContext: () => ({ getImageData: () => ({ data: new Uint8ClampedArray(128 * 128 * 4) }) }) }));
	return new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map }));
}
function panel() {
	const group = new THREE.Group();
	group.name = 'test-panel';
	group.add(new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial()), icon());
	new THREE.Scene().add(group);
	drawAsOne(group);
	return { group, work: /** @type {any} */ (group.getObjectByName('vr-panel-draw')).userData.work };
}

it('counts what it writes, and keeps the first build of a panel for later openings', () => {
	const { group, work } = panel();
	expect(work).toMatchObject({ builds: 1, patches: 0, icons: 1, first: { icons: 1 } });
	expect(work.worst).toBe(work.ms);
	expect(work.first.ms).toBe(work.ms);
	drawAsOne(group);
	expect(work).toMatchObject({ builds: 1, patches: 0 });
	/** @type {any} */ (group.children[0]).material.color.set('red');
	drawAsOne(group);
	expect(work).toMatchObject({ builds: 1, patches: 1, icons: 1 });
	group.add(icon());
	drawAsOne(group);
	expect(work).toMatchObject({ builds: 2, icons: 2, first: { icons: 1 } });
	group.removeFromParent();
	expect(panel().work.first).toBe(work.first);
});

it('a part taken out of the panel is no longer drawn', () => {
	const { group } = panel();
	const mesh = /** @type {any} */ (group.getObjectByName('vr-panel-draw'));
	expect(mesh.geometry.drawRange.count).toBe(12);
	group.remove(group.children[0]);
	drawAsOne(group);
	expect(mesh.geometry.drawRange.count).toBe(6);
});
