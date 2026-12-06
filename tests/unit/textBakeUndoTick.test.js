// @ts-nocheck — scene fixtures built ad hoc (the checkJs rule for test fixtures)
// text-bake-undo-race (unblocks #856, opentype 2): Bake then Undo BEFORE the next frame left the baked
// copy on the text. Bake swaps the carrier's geometry for a copy and drops the record; the undo puts the
// record back. The runtime never saw the gap (no tick in between), its entry still held the solid, and
// ensureSolid found the same key and returned — so the text wore the baked copy (and its cloned
// materials) for good. Reproduced here in ONE tick, with the real runtime and the real Bake.
// Mocked: text3dBuild (a box stands in for the letters), troika (no font work for an extruded text),
// and the modules textBakeRace mocks for the same reasons.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import * as THREE from 'three';

const owned = new WeakSet();
const build = { calls: 0 };
vi.mock('../../src/lib/text3dBuild.js', () => ({
	ownsGeometry: (g) => !!g && owned.has(g),
	bakeCopy: (g) => {
		const c = g.clone();
		c.userData = { baked: true };
		return c;
	},
	buildExtruded: async () => {
		build.calls++;
		const g = new THREE.BoxGeometry(1, 1, 1);
		owned.add(g);
		return { geometry: g, info: { triangles: 12 } };
	},
	extrudedMaterials: (rec, reuse) =>
		reuse ?? [new THREE.MeshStandardMaterial(), new THREE.MeshStandardMaterial()],
	releaseExtruded: () => {}
}));
vi.mock('troika-three-text', async () => {
	const T = await import('three');
	class Text extends T.Mesh {
		sync() {}
		dispose() {}
	}
	return { Text };
});
vi.mock('../../src/lib/textFonts.js', () => ({
	bundledFlatUrl: () => '/fonts/flat.woff',
	bundledSolidUrl: () => '/fonts/sans.ttf',
	fontAssetUrl: () => null,
	fontAssetHere: () => false,
	resolveFontAsset: async () => null,
	onFontLanded: () => {},
	shareFontAsset: () => {}
}));
vi.mock('../../src/lib/addObjects.js', () => ({ spawnAtPoint: () => null }));
vi.mock('$lib/objectActions', () => ({ moveObjectToGroup: () => {} }));
vi.mock('$lib/physics', () => ({ setPhysicsFor: () => {}, physicsShapeChanged: () => {} }));

const { objectsGroup } = await import('../../src/stores/sceneStore');
const { stampTextPath, applyTextPathTo, bumpTextTurn } =
	await import('../../src/lib/textPathObject.js');
const { tickTextPaths } = await import('../../src/lib/textPathRuntime.js');
const { bakeTextToMesh, applyRemoteBake } = await import('../../src/lib/textPathEdit.js');

const flush = () => new Promise((r) => setTimeout(r, 0));

let group;
/** a solid text, ticked until the runtime's own build is on it */
async function builtSolid() {
	const o = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial());
	stampTextPath(o, 'solid');
	group.add(o);
	tickTextPaths(group);
	for (let i = 0; i < 5 && !owned.has(o.geometry); i++) await flush();
	expect(owned.has(o.geometry)).toBe(true);
	return o;
}
/** what the history applier does for the props step's `before` (objectActions, 'textPath' in state) */
function undoBake(o, rec, name) {
	bumpTextTurn(o.uuid);
	applyTextPathTo(o, rec);
	o.name = name;
}

beforeEach(() => {
	const scene = new THREE.Scene();
	group = new THREE.Group();
	scene.add(group);
	objectsGroup.set(group);
	build.calls = 0;
});

describe('text-bake-undo-race: Bake then Undo before the next frame', () => {
	it('the writer: one tick later the text shows its solid again, not the baked copy', async () => {
		const o = await builtSolid();
		const solid = o.geometry;
		const solidMats = o.material;
		const rec = JSON.parse(JSON.stringify(o.userData.textPath));
		expect(await bakeTextToMesh(o.uuid)).toEqual({ ok: true });
		const baked = o.geometry;
		expect(baked.userData.baked).toBe(true);
		undoBake(o, rec, 'Text'); // no frame in between
		tickTextPaths(group);
		expect(o.userData.textPath).toBeTruthy();
		expect(o.geometry).not.toBe(baked);
		expect(o.geometry).toBe(solid);
		expect(o.material).toBe(solidMats);
		await flush();
		expect(o.geometry).toBe(solid); // and it stays
	});

	it('a peer: its own bake then the undo message before a frame — same', async () => {
		const o = await builtSolid();
		const solid = o.geometry;
		const rec = JSON.parse(JSON.stringify(o.userData.textPath));
		await applyRemoteBake(o, bumpTextTurn(o.uuid));
		expect(o.userData.textPath).toBeUndefined();
		undoBake(o, rec, 'Text');
		tickTextPaths(group);
		expect(o.geometry).toBe(solid);
		expect(o.geometry.userData?.baked).toBeUndefined();
	});

	it('a redo after the undo bakes again (a fresh copy of the solid)', async () => {
		const o = await builtSolid();
		const solid = o.geometry;
		const rec = JSON.parse(JSON.stringify(o.userData.textPath));
		await bakeTextToMesh(o.uuid);
		undoBake(o, rec, 'Text');
		tickTextPaths(group);
		await applyRemoteBake(o, bumpTextTurn(o.uuid));
		expect(o.userData.textPath).toBeUndefined();
		expect(o.geometry).not.toBe(solid);
		expect(o.geometry.userData.baked).toBe(true);
		tickTextPaths(group); // the entry goes; the mesh keeps its copy
		expect(o.geometry.userData.baked).toBe(true);
	});

	it('a bake that stays baked is left alone by the next tick', async () => {
		const o = await builtSolid();
		await bakeTextToMesh(o.uuid);
		const baked = o.geometry;
		tickTextPaths(group);
		expect(o.geometry).toBe(baked);
	});
});
