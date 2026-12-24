// @ts-nocheck (scene fixtures built ad hoc)
// Settle through the connected AI's tool on a real scene group, the real history and a recording peer: what it writes,
// one undo step, settling again, taking it away, and when it must not write.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import * as THREE from 'three';
import { get } from 'svelte/store';

vi.mock('$lib/agent/agentMode.js', () => ({ agentRequested: () => false }));
vi.mock('../../../src/lib/agent/agentMode.js', () => ({ agentRequested: () => false }));
vi.mock('$lib/geometries.svelte', async () => (await import('../helpers/geometriesStub.js')).geometriesStub());
vi.mock('../../../src/lib/flowRuntime', () => ({ isAnimatedTarget: () => false }));
vi.mock('../../../src/lib/objectActions', () => ({
	moveObjectToGroup: () => {},
	selectionTintOriginals: () => null,
	deleteObjectsByUuid: (uuids) => {
		for (const u of uuids) {
			const o = group.getObjectByProperty('uuid', u);
			history.recordObjectPresence('delete', o);
			o.parent.remove(o);
			sent.push({ type: 'delete', uuid: u });
		}
	}
}));

const { objectsGroup, lockedObjects } = await import('../../../src/stores/sceneStore');
const { peers } = await import('../../../src/stores/appStore');
const history = await import('../../../src/lib/history.js');
const { lookTool } = await import('../../../src/lib/ai/lookTools.js');

let sent, group, lawn, crate;
const patches = () => group.children.filter((o) => o.userData.settled);
const box = (name, s, x, y) => {
	const m = new THREE.Mesh(new THREE.BoxGeometry(s, s, s), new THREE.MeshStandardMaterial());
	m.name = name;
	m.position.set(x, y, 0);
	group.add(m);
	return m;
};
beforeEach(() => {
	group = new THREE.Group();
	objectsGroup.set(group);
	lockedObjects.set([]);
	sent = [];
	peers.set({ send: (m) => sent.push(m), connections: {}, peer: { id: 'me' } });
	history.undoStack.set([]);
	lawn = new THREE.Mesh(new THREE.PlaneGeometry(20, 20).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: '#4c7a2e', roughness: 0.9 }));
	lawn.name = 'Lawn';
	group.add(lawn);
	crate = box('Crate', 1, 0, 0.5);
});

describe('settle_objects', () => {
	it('one mesh in the ground look, the crate a little lower, one undo step, the ground untouched', async () => {
		const before = lawn.geometry.attributes.position.array.slice();
		const r = await lookTool('settle_objects', { objects: [crate.uuid] });
		expect(r.error).toBeUndefined();
		expect(r.settled[0]).toMatchObject({ uuid: crate.uuid, ground: 'Lawn' });
		expect(crate.position.y).toBeLessThan(0.495);
		const [p] = patches();
		expect(p.name).toBe('Settled ground');
		expect(p.material.color.getHex()).toBe(lawn.material.color.getHex());
		expect(p.material).not.toBe(lawn.material);
		expect(p.userData.settled.objects).toEqual([crate.uuid]);
		expect([...lawn.geometry.attributes.position.array]).toEqual([...before]);
		expect(sent.map((m) => m.type).sort()).toEqual(['move', 'object']);
		expect(get(history.undoStack).length).toBe(1);
		history.undo();
		expect(patches().length).toBe(0);
		expect(crate.position.y).toBeCloseTo(0.5);
	});
	it('settling again replaces the earth and does not sink twice', async () => {
		await lookTool('settle_objects', { objects: [crate.uuid] });
		const y = crate.position.y;
		await lookTool('settle_objects', { objects: [crate.uuid] });
		expect(patches().length).toBe(1);
		expect(crate.position.y).toBeCloseTo(y, 4);
	});
	it('a crate on a crate goes down with it', async () => {
		const top = box('Top', 0.5, 0, 1.25);
		await lookTool('settle_objects', { objects: [crate.uuid, top.uuid] });
		expect(top.position.y - 1.25).toBeCloseTo(crate.position.y - 0.5, 5);
	});
	it('sink: false keeps heights; remove takes the earth away', async () => {
		await lookTool('settle_objects', { objects: [crate.uuid], sink: false });
		expect(crate.position.y).toBe(0.5);
		expect(await lookTool('settle_objects', { objects: [crate.uuid], remove: true })).toMatchObject({ ok: true, removed: 1 });
		expect(patches().length).toBe(0);
	});
	it('refuses without ground, with a held object and with bad numbers, and writes nothing', async () => {
		const high = box('High', 1, 5, 6);
		expect((await lookTool('settle_objects', { objects: [high.uuid] })).error).toMatch(/nothing under/);
		expect((await lookTool('settle_objects', { objects: [crate.uuid], amount: 9 })).error).toMatch(/amount/);
		lockedObjects.set([['peer', crate.uuid]]);
		expect((await lookTool('settle_objects', { objects: [crate.uuid] })).error).toBeTruthy();
		expect(patches().length).toBe(0);
		expect(sent).toEqual([]);
	});
	it('a painted terrain hands its paint and its own bounds to the patch', async () => {
		const { createSplat, encodeSplatBlock } = await import('../../../src/lib/terrainPaintCore.js');
		lawn.userData.terrain = true;
		lawn.userData.terrainSplat = encodeSplatBlock(createSplat(8), 8);
		await lookTool('settle_objects', { objects: [crate.uuid] });
		expect(patches()[0].userData.terrainSplat).toMatchObject({ res: 8, box: [-10, -10, 20, 20] });
	});
});
