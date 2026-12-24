// World sounds: the AI's path to a surface is the Inspector's own (setSurface): one undo step, one message.
import { describe, it, expect, vi } from 'vitest';
import * as THREE from 'three';
import { objectsGroup } from '../../src/stores/sceneStore.js';
import { peers } from '../../src/stores/appStore.js';
import { setSurface } from '../../src/lib/worldSound/surfaceSet.js';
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
});
