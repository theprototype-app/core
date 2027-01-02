// @ts-nocheck: fake passes, renderers and stores built ad hoc
// The small-fix batch of 24 Dec 2026: one block per fix.
import { describe, it, expect, vi } from 'vitest';
import * as THREE from 'three';
import { HalfFloatType, UnsignedByteType } from 'three';
import { retryBusyRead } from '../../src/lib/hdri/busyRead.js';
import { retypePass } from '../../src/lib/hdri/composerHdr.js';
import { clearWhenEmpty } from '../../src/lib/outlineStale.js';
import { registerOutlineLayer, parkEditOverlays } from '../../src/lib/editOverlays.js';
import { facingDown } from '../../src/lib/sandbox/buildCodeCore.js';
import { groupArgsError, middleOf } from '../../src/lib/ai/groupArgs.js';
import { flickerLevel, flameSeed, FLAME_KINDS } from '../../src/lib/motion/tweenCore.js';
import catalog from '../../tools/agent/catalog.json';

const timeout = () => Object.assign(new Error('idb get timed out after 10000ms'), { timedOut: true });

describe('a sky whose read timed out', () => {
	it('asks again after the load has settled, and gives the sky', async () => {
		const order = [];
		let n = 0;
		const got = await retryBusyRead(async () => { order.push('read'); if (n++ < 2) throw timeout(); return 'sky'; }, {
			wanted: () => true, settled: async () => order.push('settled'), onRetry: (k) => order.push('retry ' + k), waits: [0, 0, 0]
		});
		expect(got).toBe('sky');
		expect(order).toEqual(['read', 'retry 1', 'settled', 'read', 'retry 2', 'settled', 'read']);
	});
	it('gives up after its tries, at once on a broken file, and when nobody wants it any more', async () => {
		const read = vi.fn(async () => { throw timeout(); });
		await expect(retryBusyRead(read, { wanted: () => true, settled: async () => {}, waits: [0, 0] })).rejects.toThrow('timed out');
		expect(read).toHaveBeenCalledTimes(3);
		const broken = vi.fn(async () => { throw new Error('bad file'); });
		await expect(retryBusyRead(broken, { wanted: () => true, settled: async () => {}, waits: [0] })).rejects.toThrow('bad file');
		expect(broken).toHaveBeenCalledTimes(1);
		const gone = vi.fn(async () => { throw timeout(); });
		await expect(retryBusyRead(gone, { wanted: () => false, settled: async () => {}, waits: [0] })).rejects.toThrow('timed out');
		expect(gone).toHaveBeenCalledTimes(1);
	});
});

describe('the HDR switch frees every buffer it retypes', () => {
	const target = (type) => { const t = new THREE.WebGLRenderTarget(1, 1, { type }); t.dispose = vi.fn(); return t; };
	it('own, listed and nested targets are freed; one that keeps its type is not', () => {
		const inner = { mips: [target(UnsignedByteType)], setSize() {}, initialize(_r, _a, type) { for (const m of this.mips) m.texture.type = type; } };
		const pass = { effects: [inner], history: target(HalfFloatType), outputTargetInternal: target(UnsignedByteType), setSize() {}, initialize(r, a, type) { inner.initialize(r, a, type); } };
		retypePass(pass, null, false, HalfFloatType);
		expect(inner.mips[0].texture.type).toBe(HalfFloatType);
		expect(inner.mips[0].dispose).toHaveBeenCalledTimes(1);
		expect(pass.outputTargetInternal.texture.type).toBe(HalfFloatType); // n8ao's: it has no initialize of its own
		expect(pass.outputTargetInternal.dispose).toHaveBeenCalledTimes(1);
		expect(pass.history.dispose).not.toHaveBeenCalled();
	});
});

describe('no outline without a selection', () => {
	it('the last redraw of an emptied selection is a clear, once', () => {
		const cleared = [];
		let on = null;
		const renderer = { getRenderTarget: () => 'was', setRenderTarget: (t) => (on = t), getClearColor: (c) => c.set(0x123456), getClearAlpha: () => 0.5, setClearColor: vi.fn(), clear: () => cleared.push(on) };
		const draw = vi.fn(function () { this.forceUpdate = this.selection.size > 0; });
		const fx = clearWhenEmpty({ update: draw, selection: new Set(['a']), forceUpdate: false, renderTargetMask: 'mask', renderTargetOutline: 'edges' });
		fx.update(renderer);
		fx.selection.clear();
		fx.update(renderer);
		fx.update(renderer);
		expect(draw).toHaveBeenCalledTimes(1);
		expect(cleared).toEqual(['mask', 'edges']);
		expect(on).toBe('was');
		expect(renderer.setClearColor.mock.calls.at(-1)[1]).toBe(0.5);
	});
	it('a save that ends after a deselect does not give the outline layer back', () => {
		const members = new Set();
		const off = registerOutlineLayer(9, members);
		const kept = new THREE.Mesh(), left = new THREE.Mesh();
		for (const m of [kept, left]) { members.add(m); m.layers.enable(9); }
		const root = new THREE.Group().add(kept, left);
		const restore = parkEditOverlays(root);
		members.delete(left);
		left.layers.disable(9);
		restore();
		expect(kept.layers.isEnabled(9)).toBe(true);
		expect(left.layers.isEnabled(9)).toBe(false);
		off();
	});
});

describe('build_with_code: a one-sided sheet that faces down', () => {
	const sheet = (up) => ({ positions: [0, 0, 0, 1, 0, 0, 1, 0, 1, 0, 0, 1], idx: up ? [0, 2, 1, 0, 3, 2] : [0, 1, 2, 0, 2, 3] });
	const build = (s, doubleSide = false) => ({ materials: [{ doubleSide }], items: [{ pos: new Float32Array(s.positions), idx: new Uint32Array(s.idx), mat: 0, name: 'ground' }] });
	it('is named; one facing up, or two-sided, or closed, is not', () => {
		expect(facingDown(build(sheet(false)))).toEqual(['ground']);
		expect(facingDown(build(sheet(true)))).toEqual([]);
		expect(facingDown(build(sheet(false), true))).toEqual([]);
		const box = new THREE.BoxGeometry(1, 1, 1);
		expect(facingDown({ materials: [{}], items: [{ pos: box.attributes.position.array, idx: box.index.array, mat: 0, name: 'box' }] })).toEqual([]);
	});
});

describe('group_objects arguments', () => {
	it('a wrong field is named with an example, a right call passes', () => {
		expect(groupArgsError({ name: 'G', members: ['a'] })).toMatch(/"members".*memberUuids/s);
		expect(groupArgsError({ memberUuids: 'a' })).toMatch(/must be a list/);
		expect(groupArgsError({ memberUuids: [] })).toMatch(/empty/);
		expect(groupArgsError({ memberUuids: ['a'] })).toBe(null);
	});
	it('lights alone get the middle of their points', () => {
		const a = new THREE.Object3D(), b = new THREE.Object3D();
		a.position.set(-4, 1, 0); b.position.set(-2, 3, 0);
		expect(middleOf([a, b]).toArray()).toEqual([-3, 2, 0]);
	});
});

describe('group_objects and a walking animal', () => {
	const tool = (name) => catalog.tools.find((t) => t.name === name);
	it('says to put the pivot on the ground, with a set_pivot call that exists', () => {
		const text = tool('group_objects').description;
		expect(text).toMatch(/walks or stands.*set_pivot \{updates: \[\{uuid: groupUuid, preset: "bottom"\}\]\}.*ground/s);
		expect(JSON.stringify(catalog.tools)).toMatch(/"enum":\["bottom","center"/);
	});
});

describe('Light Flicker', () => {
	const run = (data, seed = 1) => Array.from({ length: 600 }, (_, i) => flickerLevel(data, 1e6 + i / 60, seed));
	it('dips, never above the level, never dark, and moves smoothly', () => {
		for (const kind of FLAME_KINDS) {
			const v = run({ kind });
			expect(Math.max(...v), kind).toBeLessThanOrEqual(1);
			expect(Math.min(...v), kind).toBeGreaterThan(0.3);
			expect(Math.max(...v) - Math.min(...v), kind).toBeGreaterThan(0.05);
			for (let i = 1; i < v.length; i++) expect(Math.abs(v[i] - v[i - 1]), kind).toBeLessThan(0.12);
		}
	});
	it('the same for every peer, its own for every object; level and strength do what they say', () => {
		expect(run({ kind: 'fire' }, flameSeed('a'))).toEqual(run({ kind: 'fire' }, flameSeed('a')));
		expect(run({ kind: 'fire' }, flameSeed('a'))).not.toEqual(run({ kind: 'fire' }, flameSeed('b')));
		expect(new Set(run({ strength: 0, level: 2 }))).toEqual(new Set([2]));
		expect(new Set(run({ level: false }))).toEqual(new Set([0]));
	});
});
