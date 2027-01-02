// @ts-nocheck
// NODE-01 (Effects family): each effect's apply lives in its definition (`tick` / `tickPairs`), not in
// flowRuntime. These rows pin the moved bodies and keep the runtime free of the family's type compares.
import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import effects from '../../src/lib/nodes/families/effects.js';
import { nodeTickOf, corePairTicks, coreRegistryErrors } from '../../src/lib/nodes/index.js';
import { registryErrors } from '../../src/lib/nodes/registry.js';

const def = (/** @type {string} */ type) => /** @type {any} */ (effects.nodes.find((n) => n.type === type));
const obj = () => ({ uuid: 'o1', visible: true, scale: { x: 0, y: 0, z: 0, set(x, y, z) { Object.assign(this, { x, y, z }); } } });

describe('Effects family: the apply lives in the definition', () => {
	it('every moved type has exactly one runtime slot; jiggle keeps its own runtime', () => {
		for (const t of ['pulse', 'blink', 'lightswitch', 'lightintensity', 'lightflicker', 'lightcycle', 'highlight', 'pressbutton'])
			expect(typeof nodeTickOf(t), t).toBe('function');
		// order 0 first (sound, particles), then the animation players (NODE-01 part c, order 1)
		expect(corePairTicks().map(([t, p]) => [t, p.stamp])).toEqual([
			['sound', true],
			['particle', false],
			['playanim', false],
			['setexpression', false],
			['blendspeed', false],
			['setanimparam', false],
			['attachsocket', false]
		]);
		expect(def('jiggle').tick).toBeUndefined();
		expect(coreRegistryErrors()).toEqual([]);
	});

	it('the registry refuses a bad tick or two runtimes on one node', () => {
		const fam = (/** @type {any} */ extra) => [{ group: 'T', nodes: [{ type: 'tx', label: 'Tx', defaults: {}, sockets: { out: 'effect' }, card: 'AnimationNode', ...extra }] }];
		expect(registryErrors(fam({ tick: 1 })).join()).toMatch(/tick is not a function/);
		expect(registryErrors(fam({ tickPairs: { run() {} } })).join()).toMatch(/tickPairs needs/);
		expect(registryErrors(fam({ tick() {}, tickPairs: { stamp: false, run() {} } })).join()).toMatch(/pick one/);
		expect(registryErrors(fam({ tick() {}, sockets: { out: 'number' }, eval: () => 0 })).join()).toMatch(/only an effect output/);
	});

	it('pulse scales from the base pose, blink toggles visibility (the old case bodies)', () => {
		const o = obj();
		def('pulse').tick({}, { object: o, base: { scale: [1, 2, 3] }, data: { amount: 0.5, speed: 1 }, time: Math.PI / 2 });
		expect([o.scale.x, o.scale.y, o.scale.z]).toEqual([1.5, 3, 4.5]);
		def('pulse').tick({}, { object: o, base: { scale: [1, 1, 1] }, data: {}, time: 0 });
		expect(o.scale.x).toBe(1);
		def('blink').tick({}, { object: o, base: null, data: { speed: 1 }, time: 0.5 });
		expect(o.visible).toBe(true);
		def('blink').tick({}, { object: o, base: null, data: { speed: 1 }, time: 1.5 });
		expect(o.visible).toBe(false);
	});

	it('lightswitch starts on only when `on` is unwired, and marks its key live', () => {
		const calls = /** @type {any[]} */ ([]);
		const rt = {
			edges: /** @type {any[]} */ ([]),
			edgesInto: (/** @type {any[]} */ edges, /** @type {string} */ id) => edges.filter((e) => e.target === id),
			noteLiveLight: vi.fn(),
			tweenStamps: (/** @type {any} */ _n, /** @type {any} */ _c, /** @type {number} */ rest) => ({ rest, onWired: false }),
			lightOpens: new Map(),
			openEvent: vi.fn(),
			applyLightSwitch: (/** @type {any[]} */ ...a) => calls.push(a)
		};
		const anim = { id: 'n1' };
		def('lightswitch').tick(anim, { object: obj(), base: null, data: { on: true }, time: 0, ctx: {} }, rt);
		expect(rt.noteLiveLight).toHaveBeenCalledWith('n1|o1');
		expect(calls[0][4]).toEqual({ rest: 1, onWired: false, open: [] });
		rt.edges = [{ target: 'n1', targetHandle: 'on' }];
		def('lightswitch').tick(anim, { object: obj(), base: null, data: { on: true }, time: 0, ctx: {} }, rt);
		expect(calls[1][4].rest).toBe(0);
		expect(rt.openEvent).not.toHaveBeenCalled();
	});

	it('highlight reads the wired `on`, else this person hovering', () => {
		const lit = /** @type {boolean[]} */ ([]);
		const rt = {
			edges: /** @type {any[]} */ ([]),
			edgesInto: (/** @type {any[]} */ edges, /** @type {string} */ id) => edges.filter((e) => e.target === id),
			noteLiveHighlight: vi.fn(),
			isHovered: () => true,
			applyHighlight: (/** @type {any[]} */ ...a) => lit.push(a[4])
		};
		def('highlight').tick({ id: 'h' }, { object: obj(), base: null, data: { on: false }, time: 0, ctx: {} }, rt);
		rt.edges = [{ target: 'h', targetHandle: 'on' }];
		def('highlight').tick({ id: 'h' }, { object: obj(), base: null, data: { on: false }, time: 0, ctx: {} }, rt);
		expect(lit).toEqual([true, false]);
		expect(rt.noteLiveHighlight).toHaveBeenCalledWith('h|o1');
	});

	it('flowRuntime holds no Effects type compare any more', () => {
		const src = readFileSync(new URL('../../src/lib/flowRuntime.js', import.meta.url), 'utf8');
		for (const t of ['pulse', 'blink', 'lightswitch', 'lightintensity', 'lightflicker', 'lightcycle', 'pressbutton', 'sound', 'particle'])
			expect(src.match(new RegExp(`type [!=]== '${t}'`, 'g')) ?? [], t).toEqual([]);
	});
});
