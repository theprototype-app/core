// @ts-nocheck — scene fixtures built ad hoc (the checkJs rule for test fixtures)
// A scene file carries the files ITS payload names: every kind of picture and model reference, and for a saved
// entry (Sessions > Download) the files of that entry.
import { describe, it, expect, vi, beforeAll } from 'vitest';
import * as THREE from 'three';
import { unzipSync, strFromU8 } from 'fflate';

globalThis.$state = Object.assign((v) => v, { raw: (v) => v });
globalThis.$derived = Object.assign((v) => v, { by: (f) => f() });
globalThis.$effect = Object.assign(() => {}, { root: (f) => f() });

const stored = new Map();
vi.mock('../../src/lib/idb.js', () => ({
	idbGet: async (k) => stored.get(k),
	idbPut: async (k, v) => void stored.set(k, v),
	idbDelete: async (k) => void stored.delete(k),
	idbUpdate: async (k, fn) => (stored.set(k, fn(stored.get(k))), stored.get(k)),
	idbKeys: async () => [...stored.keys()]
}));
vi.mock('$app/navigation', () => ({ pushState() {}, replaceState() {}, goto() {}, beforeNavigate() {}, afterNavigate() {} }));

let S, hud, explorer, zip, fmt, assets, music;
const add = (name) => explorer.addItemFromBytes(new TextEncoder().encode('bytes of ' + name).buffer, name);
const carried = async (payload, opts) => {
	const files = unzipSync(new Uint8Array(await zip.exportSessionZip(payload, opts)));
	return JSON.parse(strFromU8(files['assets/index.json'])).map((e) => e.name).sort();
};
beforeAll(async () => {
	S = await import('../../src/stores/sceneStore');
	hud = await import('../../src/lib/hudDocs.js');
	explorer = await import('../../src/lib/explorer.js');
	zip = await import('../../src/lib/sessionZip.js');
	fmt = await import('../../src/lib/sessionFormat.js');
	assets = await import('../../src/lib/sceneAssets.js');
	music = await import('../../src/lib/sceneMusic.js');
	const g = new THREE.Group();
	g.add(new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial()));
	S.objectsGroup.set(g);
}, 120000);

describe('a scene file and the files the scene names', () => {
	it('a HUD picture is in the file', async () => {
		const pic = await add('badge.png');
		hud.setHudDocFor('scene', { elements: [{ id: 'i1', kind: 'image', src: pic.hash }] });
		const payload = fmt.buildSessionPayload('Mine', { thumbnail: false });
		expect(await carried(payload, { assets: true })).toEqual(['badge.png']);
		expect(await carried(payload, { assets: false })).toEqual([]);
	});

	it('any place in the payload counts, a prefixed name too; other scenes and scripts do not ride', async () => {
		const decal = await add('decal.webp');
		const sky = await add('sky.hdr');
		const tree = await add('tree.glb');
		const lut = await add('warm.cube');
		const scene = await add('Other.tpscene');
		const script = await add('door.js');
		const payload = {
			name: 'x', format: 1,
			objects: [{ object: { userData: { decals: [{ image: decal.hash }], scatter: { source: { hash: tree.hash } } } } }],
			environment: { hdri: { src: 'hash:' + sky.hash } },
			post: { effects: [{ params: { lut: lut.hash } }] },
			graphs: { scene: { nodes: [{ data: { level: scene.hash, src: { kind: 'asset', hash: script.hash } } }] } },
			library: { folders: [], items: [] }
		};
		expect(await carried(payload, { saved: true })).toEqual(['decal.webp', 'sky.hdr', 'tree.glb', 'warm.cube']);
	});

	it('a saved entry carries its own files', async () => {
		const own = await add('own.png');
		const open = await add('open-song.mp3');
		music.setMusicTrack(open.hash, 'open-song.mp3');
		assets.refreshSceneAssetsNow();
		const saved = { name: 'Saved', format: 1, objects: [], graphs: {}, hud: { scene: { elements: [{ kind: 'image', src: own.hash }] } } };
		expect(await carried(saved, { saved: true })).toEqual(['own.png']);
	});
});
