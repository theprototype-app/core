// @ts-nocheck: scene fixtures built ad hoc (the checkJs rule for test fixtures)
// A save made while physics runs has the places the maker gave things, not the ones they fell to.
import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';
import * as THREE from 'three';
import { get } from 'svelte/store';

globalThis.$state = Object.assign((v) => v, { raw: (v) => v });
globalThis.$derived = Object.assign((v) => v, { by: (f) => f() });
globalThis.$effect = Object.assign(() => {}, { root: (f) => f() });
globalThis.self ??= globalThis;
globalThis.requestAnimationFrame ??= (f) => setTimeout(() => f(performance.now()), 0);

// GLTFExporter writes its buffers as data URIs through FileReader, which node does not have
if (typeof globalThis.FileReader === 'undefined') {
	globalThis.FileReader = class {
		readAsDataURL(blob) {
			blob.arrayBuffer().then((buf) => {
				this.result = 'data:' + (blob.type || 'application/octet-stream') + ';base64,' + Buffer.from(buf).toString('base64');
				this.onloadend?.();
			});
		}
		readAsText(blob) {
			blob.text().then((text) => {
				this.result = text;
				this.onload?.({ target: this });
			});
		}
		readAsArrayBuffer(blob) {
			blob.arrayBuffer().then((buf) => {
				this.result = buf;
				this.onloadend?.();
			});
		}
	};
}

// and GLTFLoader's FileLoader (reading the data URIs back) reports through ProgressEvent
if (typeof globalThis.ProgressEvent === 'undefined') {
	globalThis.ProgressEvent = class extends Event {
		constructor(type, init = {}) {
			super(type);
			Object.assign(this, init);
		}
	};
}

const stored = new Map();
vi.mock('../../src/lib/idb.js', () => ({
	idbGet: async (k) => stored.get(k),
	idbPut: async (k, v) => void stored.set(k, v),
	idbDelete: async (k) => void stored.delete(k),
	idbUpdate: async (k, fn) => (stored.set(k, fn(stored.get(k))), stored.get(k)),
	idbKeys: async () => [...stored.keys()]
}));
vi.mock('$app/navigation', () => ({ pushState() {}, replaceState() {}, goto() {}, beforeNavigate() {}, afterNavigate() {} }));

let S, sim, autosave, format, box, group, release;
const undo = [];
const redo = [];
beforeAll(async () => {
	S = await import('../../src/stores/sceneStore');
	await import('../../src/lib/animatedImports.js');
	sim = await import('../../src/lib/simStart.js');
	autosave = await import('../../src/lib/autosave.js');
	format = await import('../../src/lib/sessionFormat.js');
	await import('../../src/lib/physics.js');
	const { registerRunStartPark } = await import('../../src/lib/parkHooks.js');
	registerRunStartPark(() => sim.parkAtRunStart((id) => get(S.objectsGroup).getObjectByProperty('uuid', id), undo, redo));
	autosave.autosaveEnabled.set(true);
}, 120000);
const mesh = (name, x) => {
	const m = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial());
	m.name = name;
	m.position.set(x, 5, 0);
	return m;
};
const pose = (o) => ({ pos: o.position.toArray(), rot: [o.rotation.x, o.rotation.y, o.rotation.z], scale: o.scale.toArray() });
/** everything lies on the floor now */
const fall = () => [box, group.children[0]].forEach((o) => (o.position.setY(0), o.rotation.set(1, 0, 0), o.updateMatrix()));
const move = (o, x) => {
	const before = pose(o);
	o.position.setX(x);
	undo.push({ uuid: o.uuid, before, after: pose(o) });
};
beforeEach(() => {
	stored.clear();
	undo.length = redo.length = 0;
	const root = new THREE.Group();
	box = mesh('box', 1);
	group = new THREE.Group();
	group.name = 'cart';
	group.add(mesh('part', 2));
	root.add(box, group);
	S.objectsGroup.set(root);
	sim.noteRunStart([{ object: box }, { object: group.children[0] }], []);
});
const at = (element) => element.matrix.slice(12, 15);
const session = () => {
	const [b, g] = format.buildSessionPayload('x', { thumbnail: false }).objects.map((o) => o.object);
	return [at(b), at(g.children[0])];
};

it('a scene save has the start, and the scene goes on where it was', () => {
	fall();
	expect(session()).toEqual([[1, 5, 0], [2, 5, 0]]);
	expect([box.position.y, box.rotation.x, box.matrix.elements[13], group.children[0].position.y]).toEqual([0, 1, 0, 0]);
});
it('the crash copy too, also while things go on falling during the write', async () => {
	fall();
	const writing = autosave.saveNow();
	expect(box.position.y, 'let go at once').toBe(0);
	box.position.y = -3;
	await writing;
	const { nodes } = stored.get('latest').scene;
	const y = (name) => { const n = nodes.find((k) => k.name === name); return n.matrix?.[13] ?? n.translation?.[1] ?? 0; };
	expect([y('box'), y('part')]).toEqual([5, 5]);
	expect(box.position.y).toBe(-3);
}, 60000);
it('something moved by hand meanwhile is saved where it was put; taken back, it is at its start again', () => {
	fall();
	move(box, 7);
	expect(session()[0]).toEqual([7, 0, 0]);
	redo.push(undo.pop());
	expect(session()[0]).toEqual([1, 5, 0]);
});
it('a step from before the run that is taken back during it counts', () => {
	const step = { kind: 'transformSet', items: [{ uuid: box.uuid, before: { pos: [4, 5, 0], rot: [0, 0, 0], scale: [1, 1, 1] }, after: pose(box) }] };
	undo.push(step);
	sim.noteRunStart([{ object: box }], undo);
	fall();
	expect(session()[0]).toEqual([1, 5, 0]);
	redo.push(undo.pop());
	expect(session()[0]).toEqual([4, 5, 0]);
});
it('moved by another person who builds: saved where they put it', () => {
	fall();
	box.position.set(3, 1, 0);
	sim.noteStartMove(box);
	box.position.set(3, 0, 0);
	expect(session()[0]).toEqual([3, 1, 0]);
});
it('a run that goes on in another tab keeps its start', () => {
	fall();
	sim.noteRunMoved([{ object: box }], []);
	expect(session()[0]).toEqual([1, 5, 0]);
});
it('put into another group since: it stays where it is', () => {
	fall();
	group.attach(box);
	const g = format.buildSessionPayload('x', { thumbnail: false }).objects[0].object;
	expect(at(g.children.find((c) => c.name === 'box'))[1]).toBe(0);
});
