// @ts-nocheck — scene fixtures built ad hoc (the checkJs rule for test fixtures)
// fix-autosave-stamp: the belt. Every serialiser drops the runtime scratch `__` userData keys and keeps
// the ones a real feature stores (userDataKeys.KEPT_DUNDER_KEYS). The inventory test at the bottom is
// what keeps that list honest: a new `__` key in src/ fails here until it is put on one side or the other.
import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import {
	KEPT_DUNDER_KEYS,
	isDroppedKey,
	scrubUserData,
	scrubObjectJSON,
	scrubOutbound,
	withoutScratchUserData,
	withUuidExtras, savedUuid } from '../../src/lib/userDataKeys.js';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';

// GLTFExporter writes its buffers as data URIs through FileReader, which node does not have
if (typeof globalThis.FileReader === 'undefined') {
	globalThis.FileReader = class {
		readAsDataURL(blob) {
			blob.arrayBuffer().then((buf) => {
				this.result = 'data:' + (blob.type || 'application/octet-stream') + ';base64,' + Buffer.from(buf).toString('base64');
				this.onloadend?.();
			});
		}
	};
}

/** the keys that are runtime scratch, on purpose (each named in userDataKeys.js) */
const DROPPED_ON_PURPOSE = ['__uuid', '__plugScale', '__fadeCast', '__fadeBase'];

describe('the list', () => {
	it('keeps every key a real feature stores and drops the scratch', () => {
		for (const k of KEPT_DUNDER_KEYS) expect(isDroppedKey(k)).toBe(false);
		for (const k of DROPPED_ON_PURPOSE) expect(isDroppedKey(k)).toBe(true);
		expect(isDroppedKey('__someModuleKey')).toBe(true);
		expect(isDroppedKey('physics')).toBe(false);
		expect(isDroppedKey('_single')).toBe(false);
	});

	it('scrubUserData never mutates, and hands back the same object when nothing is dropped', () => {
		const clean = { physics: { mass: 1 }, __localOnly: true };
		expect(scrubUserData(clean)).toBe(clean);
		const dirty = { physics: { mass: 1 }, __uuid: 'x', __localOnly: true };
		const out = scrubUserData(dirty);
		expect(out).toEqual({ physics: { mass: 1 }, __localOnly: true });
		expect(dirty.__uuid).toBe('x');
	});
});

describe('toJSON and the wire', () => {
	function scene() {
		const geo = new THREE.BoxGeometry(1, 1, 1);
		geo.userData.__topo = { counts: [2], tris: [0, 1] };
		const mat = new THREE.MeshStandardMaterial();
		mat.userData.__fadeBase = { opacity: 1 };
		mat.userData.__jiggleClone = true;
		const root = new THREE.Mesh(geo, mat);
		root.userData = { physics: { mass: 2 }, __uuid: root.uuid, __localOnly: true };
		const kid = new THREE.Object3D();
		kid.userData = { __plugScale: [1, 1, 1] };
		root.add(kid);
		return { root, kid, geo, mat };
	}

	it('drops the scratch from every node, geometry and material, and leaves the live scene alone', () => {
		const { root, kid, geo, mat } = scene();
		const json = scrubObjectJSON(root.toJSON());
		expect(json.object.userData).toEqual({ physics: { mass: 2 }, __localOnly: true });
		expect(json.object.children[0].userData).toBeUndefined(); // toJSON's own empty shape
		expect(json.geometries[0].userData).toEqual({ __topo: { counts: [2], tris: [0, 1] } });
		expect(json.materials[0].userData).toEqual({ __jiggleClone: true });
		// toJSON hands the LIVE userData out by reference; none of it was edited
		expect(root.userData.__uuid).toBe(root.uuid);
		expect(kid.userData.__plugScale).toEqual([1, 1, 1]);
		expect(mat.userData.__fadeBase).toEqual({ opacity: 1 });
		expect(geo.userData.__topo).toBeTruthy();
	});

	it('scrubs an object message and every object inside a batch; other messages pass untouched', () => {
		const { root } = scene();
		const one = scrubOutbound({ type: 'object', element: root.toJSON() });
		expect(JSON.stringify(one)).not.toContain('__uuid');
		const batch = scrubOutbound({ type: 'batch', items: [{ type: 'object', element: root.toJSON() }, { type: 'move', uuid: 'a' }] });
		expect(JSON.stringify(batch)).not.toContain('__uuid');
		expect(batch.items[1]).toEqual({ type: 'move', uuid: 'a' });
		const chat = { type: 'sent', message: '__uuid' };
		expect(scrubOutbound(chat)).toEqual({ type: 'sent', message: '__uuid' });
	});
});

describe('GLTF', () => {
	const exportOf = (root, wrap) => new Promise((resolve, reject) => wrap(new GLTFExporter()).parse(root, resolve, reject));

	it('drops the scratch from node, primitive and material extras; keeps the real keys', async () => {
		const geo = new THREE.BoxGeometry(1, 1, 1);
		geo.userData = { __topo: { counts: [2], tris: [0, 1] }, __bakeScratch: 1 };
		const mat = new THREE.MeshStandardMaterial();
		mat.userData = { __fadeBase: { opacity: 1 }, tpEdited: true };
		const mesh = new THREE.Mesh(geo, mat);
		mesh.name = 'm';
		mesh.userData = { __plugScale: [1, 1, 1], __localOnly: true, pick: 'grab' };
		const gltf = await exportOf(mesh, (e) => withoutScratchUserData(e));
		expect(gltf.nodes[0].extras).toEqual({ __localOnly: true, pick: 'grab' });
		expect(gltf.meshes[0].primitives[0].extras).toEqual({ __topo: { counts: [2], tris: [0, 1] } });
		expect(gltf.materials[0].extras).toEqual({ tpEdited: true });
		expect(mesh.userData.__plugScale).toEqual([1, 1, 1]);
	});

	it('a node whose extras were all scratch has no extras at all', async () => {
		const o = new THREE.Object3D();
		o.name = 'o';
		o.userData = { __plugScale: [1, 1, 1] };
		const gltf = await exportOf(o, (e) => withoutScratchUserData(e));
		expect('extras' in gltf.nodes[0]).toBe(false);
	});

	it('the uuid carry lands after the scrub: a stale __uuid is replaced, the root is not stamped', async () => {
		const root = new THREE.Group();
		const a = new THREE.Object3D();
		a.name = 'a';
		a.userData = { physics: { mass: 1 }, __uuid: 'stale' };
		root.add(a);
		root.name = 'root';
		const gltf = await exportOf(root, (e) => withUuidExtras(withoutScratchUserData(e), root));
		const byName = Object.fromEntries(gltf.nodes.map((n) => [n.name, n.extras]));
		expect(byName.a).toEqual({ physics: { mass: 1 }, __uuid: a.uuid });
		expect(byName.root).toBeUndefined();
		expect(a.userData.__uuid).toBe('stale'); // the live object is never written
	});
});

describe('the inventory', () => {
	/** every `__name` written or read as a userData key anywhere in src/ */
	function keysInSrc() {
		const found = new Set();
		const walk = (dir) => {
			for (const name of readdirSync(dir)) {
				const p = join(dir, name);
				if (statSync(p).isDirectory()) walk(p);
				else if (/\.(js|ts|svelte)$/.test(name)) {
					const text = readFileSync(p, 'utf8');
					for (const m of text.matchAll(/userData\??\.(__[A-Za-z0-9_]+)/g)) found.add(m[1]);
					for (const m of text.matchAll(/userData\??\[['"](__[A-Za-z0-9_]+)['"]\]/g)) found.add(m[1]);
				}
			}
		};
		walk(join(__dirname, '../../src'));
		return found;
	}

	it('every `__` userData key in src/ is either kept or dropped on purpose', () => {
		const unknown = [...keysInSrc()].filter((k) => !KEPT_DUNDER_KEYS.has(k) && !DROPPED_ON_PURPOSE.includes(k));
		// a new `__` key: put it on KEPT_DUNDER_KEYS (it must survive saves / the wire / exports) or on
		// DROPPED_ON_PURPOSE here (runtime scratch), and say which in userDataKeys.js
		expect(unknown).toEqual([]);
	});
});

// 1.92 int: named parts (110-named-parts) ride the geometry's userData like __topo: a save, an export and a peer send keep them
describe('named parts survive the scrubber', () => {
	it('scrubObjectJSON keeps geometry __parts and still drops scratch keys', () => {
		const parts = { names: ['nose'], bits: [1, 0] };
		const json = { object: { userData: {} }, geometries: [{ userData: { __parts: parts, __topo: { f: 1 }, __fadeBase: 1 } }] };
		const out = /** @type {any} */ (scrubObjectJSON(json));
		expect(out.geometries[0].userData.__parts).toEqual(parts);
		expect(out.geometries[0].userData.__topo).toEqual({ f: 1 });
		expect(out.geometries[0].userData).not.toHaveProperty('__fadeBase');
	});
});
describe('named parts stay off the object-JSON wire', () => {
	it('scrubOutbound drops geometry __parts (peers get parts through meshgeo only)', async () => {
		const { scrubOutbound } = await import('../../src/lib/userDataKeys.js');
		const msg = { type: 'object', element: { object: { userData: {} }, geometries: [{ userData: { __parts: { names: ['a'], bits: [1] }, __topo: { f: 1 } } }] } };
		const out = scrubOutbound(msg);
		expect(out.element.geometries[0].userData).not.toHaveProperty('__parts');
		expect(out.element.geometries[0].userData.__topo).toEqual({ f: 1 });
	});
});

describe('savedUuid (the id a saved stamp restores)', () => {
	it('keeps an id string and refuses everything else, so the object loads with a fresh id', () => {
		expect(savedUuid('3f0c9a52-5d7e-4b61-9a3e-0c1d2e3f4a5b')).toBe('3f0c9a52-5d7e-4b61-9a3e-0c1d2e3f4a5b');
		for (const bad of [undefined, null, 7, true, { a: 1 }, ['x'], '', 'x'.repeat(65)]) expect(savedUuid(bad), String(bad)).toBe(null);
	});
});
