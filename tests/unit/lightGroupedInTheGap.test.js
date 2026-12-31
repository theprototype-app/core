// @ts-nocheck
// A light that comes again is written into the light that is here (takeLight). When somebody put it into a group, or took it out
// of one, while a guest was joining, it still goes where the sender has it.
import { it, expect, vi } from 'vitest';
vi.mock('$app/navigation', () => ({ goto() {}, pushState() {}, replaceState() {}, beforeNavigate() {}, afterNavigate() {}, onNavigate() {} }));
vi.hoisted(() => { const s = (v) => v; s.raw = (v) => v; s.snapshot = (v) => v; globalThis.$state = s; const e = () => {}; e.root = () => () => {}; globalThis.$effect = e; globalThis.$derived = Object.assign((v) => v, { by: (f) => f() }); });
import * as THREE from 'three';
const { objectsGroup } = await import('../../src/stores/sceneStore');
const C = await import('../../src/lib/commandsHandler.svelte');

/** the light as the sender has it now */
const sent = (x) => {
	const l = new THREE.PointLight('#ffffff', 3);
	l.uuid = 'lamp';
	l.position.x = x;
	l.updateMatrix();
	return l.toJSON();
};
function world(inside) {
	const w = new THREE.Group(), shelf = new THREE.Group(), lamp = new THREE.PointLight('#ffffff', 1);
	shelf.uuid = 'shelf';
	lamp.uuid = 'lamp';
	w.add(shelf);
	(inside ? shelf : w).add(lamp);
	objectsGroup.set(w);
	return { w, shelf, lamp };
}
const take = (x, group, more) => C.createObject({ element: sent(x), ...more }, null, true, group, undefined, undefined, undefined, 'H');

it('put into a group: the same light, in that group, at the place it has there', async () => {
	const { shelf, lamp } = world(false);
	await take(2, 'shelf');
	expect([lamp.parent, lamp.position.x, lamp.intensity]).toEqual([shelf, 2, 3]);
	expect(shelf.children).toEqual([lamp]);
});
it('taken out of a group: the same light at the top level', async () => {
	const { w, shelf, lamp } = world(true);
	await take(4, undefined, { top: true });
	expect([lamp.parent, lamp.position.x]).toEqual([w, 4]);
	expect(shelf.children).toEqual([]);
});
it('a group we do not hold, or no word about it: it stays where it is', async () => {
	const { shelf, lamp } = world(true);
	await take(5, 'not here');
	expect([lamp.parent, lamp.position.x]).toEqual([shelf, 5]);
	await take(6, undefined);
	expect([lamp.parent, lamp.position.x]).toEqual([shelf, 6]);
});
