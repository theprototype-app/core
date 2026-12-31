// @ts-nocheck: plain fixtures; the code under test is typed
// prepare-at-once: the set of lights changes in the scene at once and in the pictures when its programs are there.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import * as THREE from 'three';
import { readFileSync } from 'node:fs';

const asked = vi.hoisted(() => []);
vi.mock('../../src/lib/render/lightArrival.js', () => ({ lightsChange: (change) => new Promise((done) => asked.push({ change, done })) }));
import { globalScene } from '../../src/stores/sceneStore';
import { holdLight, lightsLeave, lightsReturn, switchShadow, takeLight } from '../../src/lib/render/lightSet.js';
import { asPicture, picture } from '../../src/lib/render/view.js';
import { objectsGroup } from '../../src/stores/sceneStore';
import { undo, redo, recordObjectPresence, undoStack, redoStack } from '../../src/lib/history.js';
import { disposeTree } from '../../src/lib/disposeTree.js';

const camera = new THREE.PerspectiveCamera();
/** what both renderers take into a program: which lights, and which of them cast a shadow */
const set = (scene) => {
	const out = [];
	scene.traverseVisible((o) => o.isLight && o.layers.test(camera.layers) && out.push(o.name + (o.castShadow ? ' shadow' : '')));
	return out.sort();
};
/** the same, in a picture of the main view */
const inPicture = (scene) => {
	let s;
	asPicture(() => (s = set(scene)))();
	return s;
};
const turn = () => new Promise((r) => setTimeout(r, 5));
const lamp = (name, shadow = false) => Object.assign(new THREE.PointLight(0xffffff, 3), { name, castShadow: shadow });
/** the lazy half says the programs are there */
async function arrive() {
	await turn();
	const { change, done } = asked.shift();
	change.open(true);
	change.end();
	done();
	await turn();
}
let scene, group;
beforeEach(() => {
	asked.length = 0;
	scene = new THREE.Scene();
	group = new THREE.Group();
	scene.add(group);
	globalScene.set(scene);
});

describe('a light that is deleted', () => {
	it('is out of the scene and dark at once; the pictures keep their set until the programs without it are there', async () => {
		const model = new THREE.Group();
		const a = lamp('a', true);
		model.add(a);
		group.add(model, lamp('b'));
		const before = inPicture(scene);
		a.shadow.map = new THREE.WebGLRenderTarget(4, 4);
		let freed = 0;
		a.shadow.map.addEventListener('dispose', () => freed++);
		const keep = new Set(lightsLeave(model));
		group.remove(model);
		disposeTree(model, { keep });
		expect(freed).toBe(0); // still drawn with
		expect(model.children).toEqual([a]);
		expect(a.parent).toBe(model); // the deleted object is whole
		expect(inPicture(scene)).toEqual(before);
		expect(a.intensity).toBe(0);
		a.intensity = 3; // a light node hands the maker's value back
		expect(a.intensity).toBe(0);
		await turn();
		const { change } = asked[0];
		change.open(true);
		expect(set(scene)).toEqual(['b']); // what is prepared
		expect(change.taken([a])).toBe(false);
		expect(change.taken([])).toBe(true);
		change.open(false);
		expect(inPicture(scene)).toEqual(before);
		await arrive();
		expect(inPicture(scene)).toEqual(['b']);
		expect(scene.children).toEqual([group]);
		expect(freed).toBe(1);
		expect(a.intensity).toBe(3);
	});
	it('put back by an undo meanwhile it shines at once, once in the scene', async () => {
		const a = lamp('a');
		group.add(a);
		lightsLeave(a);
		group.remove(a);
		group.add(a);
		expect(a.intensity).toBe(3);
		expect(inPicture(scene)).toEqual(['a']);
		await turn();
		expect(asked[0].change.here(scene)).toBe(false);
		await arrive();
		expect(inPicture(scene)).toEqual(['a']);
		expect(a.intensity).toBe(3);
	});
	it('undo of a delete: in the scene at once, in the pictures with its programs; redo takes it out the same way', async () => {
		objectsGroup.set(group);
		undoStack.set([]);
		redoStack.set([]);
		const model = Object.assign(new THREE.Group(), { name: 'model' });
		model.add(lamp('a', true));
		group.add(model, lamp('b'));
		recordObjectPresence('delete', model);
		group.remove(model);
		undo();
		const back = group.getObjectByName('a');
		expect(back.intensity).toBe(3);
		expect(inPicture(scene)).toEqual(['b']);
		await arrive();
		expect(inPicture(scene)).toEqual(['a shadow', 'b']);
		redo();
		expect(group.getObjectByName('a')).toBeUndefined();
		expect(inPicture(scene)).toEqual(['a shadow', 'b']);
		expect(back.intensity).toBe(0);
		await arrive();
		expect(inPicture(scene)).toEqual(['b']);
	});
	it('a light still drawn as it leaves is not taken out of the pictures by an undo', () => {
		const a = lamp('a');
		group.add(a);
		lightsLeave(a);
		group.remove(a);
		lightsReturn(a);
		group.add(a);
		expect(inPicture(scene)).toEqual(['a']);
		expect(a.intensity).toBe(3);
	});
	it('a hidden light, one that is itself still held, or an object without lights: nothing is kept', () => {
		const off = Object.assign(lamp('off'), { visible: false });
		const held = lamp('new');
		holdLight(held);
		group.add(off, held, new THREE.Mesh());
		for (const o of [...group.children]) {
			expect(lightsLeave(o)).toEqual([]);
			group.remove(o);
		}
		expect(scene.children).toEqual([group]);
	});
	it('both ways to delete ask for it after the undo step and before the light is gone', () => {
		const src = readFileSync('src/lib/commandsHandler.svelte.js', 'utf8');
		expect(src).toMatch(/recordObjectPresence\('delete', object\);[\s\S]{0,300}lightsLeave\(object\)\) keep\.add\(shadow\);[\s\S]{0,200}\.remove\(object\);\s+disposeTree\(object, \{ keep \}\)/);
		expect(src.slice(src.indexOf('export async function deleteObject'))).toMatch(/lightsLeave\(object\)\) keep\.add\(shadow\);\s+object\.parent\?\.remove\(object\);/);
	});
});

describe("a light's shadow that is switched", () => {
	it('is switched for everybody but the pictures, which follow when the programs are there', async () => {
		for (const on of [true, false]) {
			const a = lamp('a', !on);
			group.clear();
			group.add(a);
			const before = inPicture(scene);
			switchShadow(a, on);
			expect(a.castShadow).toBe(on); // the Inspector, a save, the message to other people
			expect(!!a.toJSON().object.castShadow).toBe(on);
			expect(a.clone().castShadow).toBe(on);
			expect(inPicture(scene)).toEqual(before);
			expect(picture.drawing).toBe(false);
			await turn();
			asked[0].change.open(true);
			expect(inPicture(scene)).not.toEqual(before);
			asked[0].change.open(false);
			await arrive();
			expect(inPicture(scene)).toEqual(on ? ['a shadow'] : ['a']);
			expect(Object.getOwnPropertyDescriptor(a, 'castShadow')).toMatchObject({ value: on, writable: true });
		}
	});
	it('switched twice: the newest counts, and one set is asked for', async () => {
		const a = lamp('a');
		group.add(a);
		switchShadow(a, true);
		switchShadow(a, false);
		await turn();
		expect(asked.length).toBe(1);
		await arrive();
		expect(a.castShadow).toBe(false);
	});
	it('a light that is not in the pictures is switched directly', () => {
		const a = lamp('a');
		switchShadow(a, true);
		expect(Object.getOwnPropertyDescriptor(a, 'castShadow').value).toBe(true);
		expect(asked.length).toBe(0);
	});
	it('the Inspector, the connected AI, an undo and a peer all switch it this way', () => {
		expect(readFileSync('src/components/menu/Inspector.svelte', 'utf8')).toMatch(/setLights\(\(light\) => switchShadow\(light, on\)/);
		expect(readFileSync('src/lib/ai/tools.js', 'utf8')).not.toMatch(/light\.castShadow = /);
		expect(readFileSync('src/lib/multiEdit.js', 'utf8')).not.toMatch(/light\.castShadow = /);
		expect(readFileSync('src/lib/commandsHandler.svelte.js', 'utf8')).toMatch(/mesh\?\.isLight\) switchShadow\(mesh, data\.castShadow\)/);
	});
	it('a picture that throws ends the picture', () => {
		expect(() =>
			asPicture(() => {
				throw new Error('x');
			})()
		).toThrow('x');
		expect(picture.drawing).toBe(false);
	});
});

describe('a light that comes again from another person', () => {
	const wire = (light) => new THREE.ObjectLoader().parse(JSON.parse(JSON.stringify(light.toJSON())));
	it('is written into the light that is here: same object, same shadow map, the new values', () => {
		for (const make of [() => new THREE.PointLight(), () => new THREE.SpotLight(), () => new THREE.DirectionalLight(), () => new THREE.HemisphereLight(), () => new THREE.RectAreaLight()]) {
			const light = make();
			group.add(light);
			const { shadow, target } = light;
			if (shadow) shadow.map = { mark: 1 };
			const theirs = wire(light);
			theirs.name = 'theirs';
			theirs.position.set(1, 2, 3);
			theirs.intensity = 7;
			theirs.color.set('#ff0000');
			theirs.userData = { note: 'x' };
			if (theirs.shadow) theirs.shadow.bias = -0.01;
			if (theirs.isSpotLight) theirs.angle = 0.3;
			if (theirs.isDirectionalLight) theirs.shadow.camera.far = 77;
			theirs.updateMatrix();
			const said = wire(theirs).toJSON().object;
			expect(takeLight(light, theirs)).toEqual([]);
			expect(group.children).toEqual([light]);
			expect(light.shadow).toBe(shadow);
			expect(light.target).toBe(target);
			if (shadow) expect(shadow.map).toEqual({ mark: 1 });
			light.updateMatrix();
			const now = light.toJSON().object;
			delete now.target;
			delete said.target;
			delete now.shadow?.camera?.uuid;
			delete said.shadow?.camera?.uuid;
			if (!light.isDirectionalLight) (delete now.shadow?.camera, delete said.shadow?.camera);
			expect(now).toEqual(said);
			group.clear();
		}
	});
	it('a shadow they switched is a switch here: the pictures keep the old set until the programs are there', async () => {
		const a = lamp('a', false);
		group.add(a, lamp('b'));
		const theirs = wire(a);
		theirs.castShadow = true;
		const before = inPicture(scene);
		takeLight(a, theirs);
		expect(a.castShadow).toBe(true);
		expect(inPicture(scene)).toEqual(before);
		await arrive();
		expect(inPicture(scene)).toEqual(['a shadow', 'b']);
	});
	it('no set changes = nothing is prepared; a second message during a switch wins at the end', async () => {
		const a = lamp('a', true);
		group.add(a);
		const dim = wire(a);
		dim.intensity = 1;
		takeLight(a, dim);
		await turn();
		expect(asked.length).toBe(0);
		const off = wire(a);
		off.castShadow = false;
		takeLight(a, off);
		takeLight(a, wire(Object.assign(lamp('a', true), { uuid: a.uuid })));
		await arrive();
		expect(a.castShadow).toBe(true);
		expect(Object.hasOwn(a, 'castShadow')).toBe(true);
	});
	it('takes their children under their own ids and gives the old ones back; another kind of light is not taken', () => {
		const a = new THREE.DirectionalLight();
		const old = new THREE.Object3D();
		a.add(old);
		group.add(a);
		const theirs = wire(a);
		const child = theirs.children[0];
		expect(takeLight(a, theirs)).toEqual([old]);
		expect(a.children).toEqual([child]);
		expect(child.uuid).toBe(old.uuid);
		expect(takeLight(a, lamp('p'))).toBe(null);
		expect(takeLight(new THREE.Mesh(), a)).toBe(null);
	});
});
