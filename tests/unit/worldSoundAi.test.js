// World sounds: the AI's path to a surface is the Inspector's own (setSurface): one undo step, one message.
import { describe, it, expect, vi } from 'vitest';
import * as THREE from 'three';
import { objectsGroup } from '../../src/stores/sceneStore.js';
import { peers } from '../../src/stores/appStore.js';
import { setOwnSound, setSurface } from '../../src/lib/worldSound/surfaceSet.js';
import { ownSoundOf, ownSoundOn } from '../../src/lib/worldSound/surfaces.js';
import { validateWireMessage } from '../../src/lib/wireValidate.js';
import { areasOf } from '../../src/lib/ai/propPaths/core.js';
import '../../src/lib/ai/propPaths/areas/surface.js';

describe('surface.type', () => {
	it('sets, reads back, says auto again, and tells peers once a change', async () => {
		const o = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial());
		const group = new THREE.Group();
		group.add(o);
		objectsGroup.set(/** @type {any} */ (group));
		const send = vi.fn();
		peers.set(/** @type {any} */ ({ send }));
		const area = /** @type {any} */ (areasOf('object').find((a) => a.id === 'surface'));
		const read = () => area.fields(o).find((/** @type {any} */ f) => f.key === 'type').get(o);
		expect(read()).toBe('auto');
		expect(await area.write(o, { type: 'metal' })).toEqual({});
		expect(o.userData.surface).toEqual({ type: 'metal' });
		expect(read()).toBe('metal');
		await area.write(o, { type: 'metal' });
		expect(send.mock.calls.map((c) => c[0])).toEqual([{ type: 'objectparams', parameter: 'surface', uuid: o.uuid, surface: { type: 'metal' } }]);
		await area.write(o, { type: 'auto' });
		expect('surface' in o.userData).toBe(false);
		expect(send).toHaveBeenCalledTimes(2);
		expect(setSurface('nobody', 'wood')).toBe(false);
	});
	it('a sound of its own keeps the type, the type keeps the sound, and one undo step is one message', () => {
		const o = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial());
		const group = new THREE.Group();
		group.add(o);
		objectsGroup.set(/** @type {any} */ (group));
		const send = vi.fn();
		peers.set(/** @type {any} */ ({ send }));
		const hash = 'a'.repeat(64);
		setSurface(o.uuid, 'wood');
		expect(setOwnSound(o.uuid, { hash, name: 'knock.mp3' })).toBe(true);
		expect(o.userData.surface).toEqual({ type: 'wood', sound: { hash, name: 'knock.mp3' } });
		setSurface(o.uuid, 'auto');
		expect(o.userData.surface).toEqual({ sound: { hash, name: 'knock.mp3' } });
		expect(ownSoundOn(o, group)).toBe(hash);
		for (const c of send.mock.calls) expect(validateWireMessage(c[0])).toBe(true);
		setOwnSound(o.uuid, null);
		expect('surface' in o.userData).toBe(false);
		expect(send).toHaveBeenCalledTimes(4);
	});
	it('a tag from outside with a wrong sound is refused on the wire and read as none', () => {
		for (const sound of [{ hash: 5 }, { hash: 'x'.repeat(200) }, 'url', { hash: 'a'.repeat(64), name: 'n'.repeat(200) }])
			expect(validateWireMessage({ type: 'objectparams', parameter: 'surface', uuid: '11111111-1111-4111-8111-111111111111', surface: { sound } })).toBe(false);
		for (const hash of ['https://x.test/a.mp3', '../a', '', 7]) expect(ownSoundOf({ sound: { hash } })).toBe('');
	});
});
