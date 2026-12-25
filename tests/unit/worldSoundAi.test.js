// World sounds: the AI's path to a surface is the Inspector's own (setSurface): one undo step, one message.
import { describe, it, expect, vi } from 'vitest';
import * as THREE from 'three';
import { get } from 'svelte/store';
import { undoStack } from '../../src/lib/history.js';
import { withHistoryGesture } from '../../src/lib/historyGesture.js';
import { objectsGroup } from '../../src/stores/sceneStore.js';
import { peers } from '../../src/stores/appStore.js';
import { setSurface } from '../../src/lib/worldSound/surfaceSet.js';
import { cleanTag, tuningOf } from '../../src/lib/worldSound/surfaces.js';
import { validateWireMessage } from '../../src/lib/wireValidate.js';
import { areasOf } from '../../src/lib/ai/propPaths/core.js';
import '../../src/lib/ai/propPaths/areas/surface.js';

/** two things in a scene, the area and what peers are told */
function scene() {
	const [o, p] = [0, 1].map(() => new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial()));
	const group = new THREE.Group();
	group.add(o, p);
	objectsGroup.set(/** @type {any} */ (group));
	const send = vi.fn();
	peers.set(/** @type {any} */ ({ send }));
	const area = /** @type {any} */ (areasOf('object').find((a) => a.id === 'surface'));
	return { o, p, group, send, area, read: (/** @type {string} */ key) => area.fields(o).find((/** @type {any} */ f) => f.key === key).get(o) };
}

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
		expect(setSurface('nobody', { type: 'wood' })).toBe(false);
	});
	it('every part is set on its own, keeps the others, comes back, and each change is one message', async () => {
		const { o, send, area, read } = scene();
		const hash = 'a'.repeat(64), other = 'b'.repeat(64);
		setSurface(o.uuid, { type: 'wood' });
		setSurface(o.uuid, { steps: { hash, name: 'knock.mp3' } });
		setSurface(o.uuid, { hits: { hash: other } });
		expect(await area.write(o, { version: 'recorded', volume: 0.5, pitch: -3, soft: 0.25, walks: false })).toEqual({});
		expect(o.userData.surface).toEqual({ type: 'wood', version: 'recorded', steps: { hash, name: 'knock.mp3' }, hits: { hash: other }, volume: 0.5, pitch: -3, soft: 0.25, walks: false });
		for (const [key, value] of Object.entries({ type: 'wood', version: 'recorded', steps: hash, hits: other, volume: 0.5, pitch: -3, soft: 0.25, walks: false })) expect(read(key), key).toBe(value);
		expect(read('heard')).toBe('wood, recorded');
		expect(send).toHaveBeenCalledTimes(4);
		for (const c of send.mock.calls) expect(validateWireMessage(c[0])).toBe(true);
		// the usual value takes the part off again
		await area.write(o, { type: 'auto', version: 'scene', steps: '', hits: '', volume: 1, pitch: 0, soft: 0, walks: true });
		expect('surface' in o.userData).toBe(false);
	});
	it('a sound that is not in the library is refused in words, and nothing is written', async () => {
		const { o, send, area } = scene();
		for (const key of ['steps', 'hits']) expect((await area.write(o, { [key]: 'c'.repeat(64) })).errors[0]).toContain('surface.' + key);
		expect(send).not.toHaveBeenCalled();
	});
	it('several things are one undo step, and a drag of a slider is one too', () => {
		const { o, p, send } = scene();
		const steps = () => get(undoStack).length;
		const before = steps();
		setSurface([o.uuid, p.uuid], { volume: 0.5 });
		expect(steps()).toBe(before + 1);
		expect(send).toHaveBeenCalledTimes(2);
		const drag = {};
		for (const pitch of [1, 2, 3]) withHistoryGesture(drag, () => setSurface(o.uuid, { pitch }));
		expect(steps()).toBe(before + 2);
		expect(o.userData.surface).toEqual({ volume: 0.5, pitch: 3 });
	});
	it('a tag from outside with a wrong part is refused on the wire and read as none', () => {
		const say = (/** @type {any} */ surface) => validateWireMessage({ type: 'objectparams', parameter: 'surface', uuid: '11111111-1111-4111-8111-111111111111', surface });
		for (const bad of [{ hash: 5 }, { hash: 'x'.repeat(200) }, 'url', { hash: 'a'.repeat(64), name: 'n'.repeat(200) }, null]) for (const k of ['steps', 'hits']) expect(say({ [k]: bad })).toBe(false);
		for (const bad of [{ volume: 'loud' }, { volume: 1e9 }, { pitch: NaN }, { soft: null }, { walks: 1 }, { version: 7 }, { version: 'x'.repeat(30) }]) expect(say(bad)).toBe(false);
		for (const hash of ['https://x.test/a.mp3', '../a', '', 7]) expect(cleanTag({ steps: { hash } })).toBe(null);
	});
	it('each part comes from the nearest tag that says it', () => {
		const { o, group } = scene();
		const inner = new THREE.Group();
		group.add(inner);
		inner.add(o);
		inner.userData.surface = { volume: 0.5, version: 'generated', hits: { hash: 'h'.repeat(20) } };
		o.userData.surface = { version: 'recorded', pitch: 5 };
		expect(tuningOf(o, group)).toEqual({ version: 'recorded', steps: '', hits: 'h'.repeat(20), volume: 0.5, pitch: 5, soft: 0 });
	});
});
