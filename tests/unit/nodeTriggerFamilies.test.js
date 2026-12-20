// NODE-01 part A: the Triggers, Input and Character families carry their own runtime halves. Click / grab / key
// sources say which event fires them (`trigger.on`, `trigger.key`), the Character actions carry their per-tick turn
// (`trigger.act`), Random its trigger-log push (`trigger.push`), and the three value sources wired straight to an
// object carry that apply (`drive`). The bodies moved verbatim from flowRuntime; these rows pin what they do with a
// stub `rt`, and that flowRuntime no longer names the moved types at those sites.
import { describe, test, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { registryErrors } from '../../src/lib/nodes/registry.js';
import { nodeTriggerOf, nodeDriveOf, coreTriggerTypes, coreDriveTypes, coreRegistryErrors } from '../../src/lib/nodes/index.js';

/** an ActLocals with these handles firing (each handle answers once, the consume rule) @param {any} data @param {string[]} live */
function act(data, live) {
	/** @type {string[]} */
	const asked = [];
	const left = new Set(live);
	return {
		asked,
		x: { data, time: 1, ctx: {}, fired: (/** @type {string} */ h) => (asked.push(h), left.delete(h)) }
	};
}

/** a stub of the runtime helpers a Character action reaches */
function charRt(target = /** @type {string | null} */ ('u1')) {
	/** @type {any[]} */
	const calls = [];
	const rt = /** @type {any} */ ({
		num: (/** @type {any} */ v) => Number(v) || 0,
		DEFAULT_FLY_SPEED: 0.1,
		charTargetOf: () => target,
		setPlayMoveSpeed: (/** @type {number} */ v) => calls.push(['speed', v]),
		possessRef: {
			release: () => calls.push(['release']),
			possess: (/** @type {string} */ u, /** @type {any} */ o) => calls.push(['possess', u, o.camera, o.speed]),
			stopFollowCam: () => calls.push(['stop']),
			startFollowCam: (/** @type {string} */ u) => calls.push(['follow', u])
		}
	});
	return { rt, calls };
}

const scaled = () => ({ scale: { v: /** @type {number[]} */ ([]), set(/** @type {number[]} */ ...a) { this.v = a; } } });

describe('NODE-01 part A: the event and apply halves live on the definitions', () => {
	test('which types carry which half (and nothing else does)', () => {
		expect(coreTriggerTypes('on', 'click')).toEqual(['onclick']);
		expect(coreTriggerTypes('on', 'grab')).toEqual(['ongrab']);
		expect(coreTriggerTypes('check')).toEqual(['onclick']);
		expect(coreTriggerTypes('key')).toEqual(['keypress', 'gamepadbutton']);
		expect(nodeTriggerOf('keypress')?.key).toBe('keyboard');
		expect(nodeTriggerOf('gamepadbutton')?.key).toBe('gamepad');
		expect(coreTriggerTypes('act').sort()).toEqual(['camerafollow', 'movespeed', 'possessnode']);
		expect(coreTriggerTypes('push')).toEqual(['random', 'latch', 'once', 'counter']); // part D: the Logic family's push consumers joined Random
		expect(coreDriveTypes()).toEqual(['slider', 'colorpicker', 'switcher']);
		expect(nodeDriveOf('number')).toBeUndefined();
		expect(coreRegistryErrors()).toEqual([]);
	});

	test('the registry refuses a bad trigger or drive', () => {
		const fam = (/** @type {any} */ extra, out = 'event') => [
			{ group: 'T', nodes: [{ type: 'tx', label: 'Tx', defaults: {}, sockets: { out }, card: 'AnimationNode', eval: null, ...extra }] }
		];
		expect(registryErrors(fam({ trigger: 1 })).join()).toMatch(/trigger is not an object/);
		expect(registryErrors(fam({ trigger: { on: 'tap' } })).join()).toMatch(/is not click or grab/);
		expect(registryErrors(fam({ trigger: { key: 'mouse' } })).join()).toMatch(/is not keyboard or gamepad/);
		expect(registryErrors(fam({ trigger: { act: 1 } })).join()).toMatch(/trigger.act is not a function/);
		expect(registryErrors(fam({ trigger: { push: 1 } })).join()).toMatch(/trigger.push is not a function/);
		expect(registryErrors(fam({ trigger: { fire: () => 0 } })).join()).toMatch(/trigger.fire is not a trigger key/);
		expect(registryErrors(fam({ trigger: { on: 'click' } }, 'effect')).join()).toMatch(/only an event source/);
		expect(registryErrors(fam({ drive: 'x' })).join()).toMatch(/drive is not a function/);
		expect(registryErrors(fam({ trigger: { on: 'click', check: true } }))).toEqual([]);
	});

	test('Possess Object: release first, then possess the target with the card settings', () => {
		const { rt, calls } = charRt();
		const { x, asked } = act({ camera: 'orbit', speed: 6 }, ['release', 'trigger']);
		nodeTriggerOf('possessnode')?.act?.({ id: 'p' }, /** @type {any} */ (x), rt);
		expect(asked).toEqual(['release', 'trigger']);
		expect(calls).toEqual([['release'], ['possess', 'u1', 'orbit', 6]]);
		// an unknown camera falls back to chase; no target = no possess
		const one = charRt();
		nodeTriggerOf('possessnode')?.act?.({ id: 'p' }, /** @type {any} */ (act({ camera: 'side' }, ['trigger']).x), one.rt);
		expect(one.calls).toEqual([['possess', 'u1', 'chase', 4]]);
		const none = charRt(null);
		nodeTriggerOf('possessnode')?.act?.({ id: 'p' }, /** @type {any} */ (act({}, ['trigger']).x), none.rt);
		expect(none.calls).toEqual([]);
	});

	test('Camera Follow stops before it starts; Move Speed writes on `set` only', () => {
		const { rt, calls } = charRt();
		nodeTriggerOf('camerafollow')?.act?.({ id: 'c' }, /** @type {any} */ (act({}, ['stop', 'trigger']).x), rt);
		nodeTriggerOf('movespeed')?.act?.({ id: 'm' }, /** @type {any} */ (act({ value: 0.4 }, []).x), rt);
		nodeTriggerOf('movespeed')?.act?.({ id: 'm' }, /** @type {any} */ (act({ value: 0.4 }, ['set']).x), rt);
		nodeTriggerOf('movespeed')?.act?.({ id: 'm' }, /** @type {any} */ (act({}, ['set']).x), rt);
		expect(calls).toEqual([['stop'], ['follow', 'u1'], ['speed', 0.4], ['speed', 0.1]]);
	});

	test('Random: only a reroll leaves a push entry, counted, stamped with the pulse', () => {
		const push = /** @type {any} */ (nodeTriggerOf('random')?.push);
		expect(push('seed', 5, undefined)).toBeUndefined();
		expect(push('reroll', 5, undefined)).toEqual({ count: 1, lastT: 5 });
		expect(push('reroll', 7, { count: 1, lastT: 5 })).toEqual({ count: 2, lastT: 7 });
	});

	test('drive: slider scales (through the base when animated), color sets, switcher swaps the shape once', () => {
		const slider = /** @type {any} */ (nodeDriveOf('slider'));
		const o = scaled();
		slider({ data: { value: 40 } }, o, undefined);
		expect(o.scale.v).toEqual([2, 2, 2]);
		slider({ data: { value: 1000 } }, o, undefined);
		expect(o.scale.v).toEqual([5, 5, 5]);
		const base = /** @type {any} */ ({});
		const o2 = scaled();
		slider({ data: {} }, o2, base);
		expect(base.scale).toEqual([1, 1, 1]);
		expect(o2.scale.v).toEqual([]);

		/** @type {string[]} */
		const colors = [];
		const lit = { material: { color: { set: (/** @type {string} */ c) => colors.push(c) } } };
		nodeDriveOf('colorpicker')?.({ data: { color: '#00ff00' } }, lit, undefined, /** @type {any} */ ({}));
		nodeDriveOf('colorpicker')?.({ data: {} }, lit, undefined, /** @type {any} */ ({}));
		expect(colors).toEqual(['#00ff00']);

		let disposed = 0;
		const made = /** @type {string[]} */ ([]);
		const rt = /** @type {any} */ ({
			num: (/** @type {any} */ v) => Number(v) || 0,
			switcherItems: (/** @type {any} */ d) => d.items,
			THREE: {
				ConeGeometry: function () { made.push('cone'); /** @type {any} */ (this).dispose = () => disposed++; },
				BoxGeometry: function () { made.push('box'); /** @type {any} */ (this).dispose = () => disposed++; }
			}
		});
		const box = /** @type {any} */ ({ userData: {}, geometry: { dispose: () => disposed++ } });
		const sw = /** @type {any} */ (nodeDriveOf('switcher'));
		sw({ data: { items: ['cube', 'pyramid'], index: 1 } }, box, undefined, rt);
		sw({ data: { items: ['cube', 'pyramid'], index: 1 } }, box, undefined, rt);
		expect([box.userData.switcherShape, made, disposed]).toEqual(['pyramid', ['cone'], 1]);
		sw({ data: { items: ['cube', 'pyramid'], index: 9 } }, box, undefined, rt);
		expect([box.userData.switcherShape, made]).toEqual(['pyramid', ['cone']]);
		sw({ data: { items: ['cube', 'pyramid'], index: 0 } }, box, undefined, rt);
		expect([box.userData.switcherShape, made, disposed]).toEqual(['cube', ['cone', 'box'], 2]);
		const noGeo = /** @type {any} */ ({ userData: {} });
		sw({ data: { items: ['cube', 'pyramid'], index: 1 } }, noGeo, undefined, rt);
		expect(noGeo.userData.switcherShape).toBeUndefined();
	});

	test('flowRuntime dispatches through the halves (the moved type compares are gone)', () => {
		const src = readFileSync(new URL('../../src/lib/flowRuntime.js', import.meta.url), 'utf8');
		expect(src).not.toMatch(/type [!=]== '(possessnode|camerafollow|movespeed|colorpicker|slider|random|ongrab)'/);
		expect(src).not.toMatch(/type [!=]== '(keypress|gamepadbutton)'/);
		expect(src).not.toMatch(/node\.type !== 'onclick'|node\.type === 'onclick' &&/);
		expect(src).toMatch(/nodeTriggerOf\(node\.type\)\?\.act/);
		expect(src).toMatch(/nodeDriveOf\(source\.type\)/);
	});
});
