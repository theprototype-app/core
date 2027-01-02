// bake-slot-shader: a bake draw of own GLSL goes through the same first-frame rules (shaderCodeGuard guardedCodeDraw)
import { describe, it, expect, afterEach } from 'vitest';
import { get } from 'svelte/store';

const { globalRenderer } = await import('../../src/stores/sceneStore');
const { safeStorage } = await import('../../src/lib/safeStorage');
const guard = await import('../../src/lib/shaderCodeGuard.js');

const journal = () => JSON.parse(safeStorage.getItem('shaderCodeJournal') || '[]');
const blocked = () => get(guard.shaderCodeBlocked);
/** a renderer whose program for `material` says `runnable` */
const rendererWith = (/** @type {any} */ material, runnable = true) =>
	/** @type {any} */ ({
		properties: { get: (/** @type {any} */ m) => (m === material ? { currentProgram: { diagnostics: { runnable, fragmentShader: { log: 'ERROR: 0:3: bad' } } } } : {}) }
	});

afterEach(() => {
	guard.shaderCodeGuardForTest.setFenceStuck(false);
	guard.shaderCodeGuardForTest.setFirstFrameMs(6000);
	globalRenderer.set(/** @type {any} */ (null));
});

describe('guardedCodeDraw', () => {
	it('journals the hash for the whole draw and clears it after a good one', () => {
		const material = {};
		globalRenderer.set(rendererWith(material));
		let during = null;
		const why = guard.guardedCodeDraw(material, 'h-good', () => {
			during = journal().includes('h-good');
		});
		expect(why).toBe('');
		expect(during).toBe(true);
		expect(journal()).not.toContain('h-good');
		expect(guard.shaderCodeGuardForTest.activeHashes()).not.toContain('h-good');
		expect(blocked()['h-good']).toBeUndefined();
	});
	it('keeps a hash that was already running in the context-loss set', () => {
		const material = {};
		globalRenderer.set(rendererWith(material));
		guard.watchFirstFrame({ userData: {} }, 'h-live', () => {});
		expect(guard.guardedCodeDraw(material, 'h-live', () => {})).toBe('');
		expect(guard.shaderCodeGuardForTest.activeHashes()).toContain('h-live');
	});
	it('does not draw blocked code', () => {
		guard.blockShaderCode('h-blocked', 'off here');
		let drew = false;
		expect(guard.guardedCodeDraw({}, 'h-blocked', () => (drew = true))).toBe('off here');
		expect(drew).toBe(false);
	});
	it('blocks code the driver refuses', () => {
		const material = {};
		globalRenderer.set(rendererWith(material, false));
		expect(guard.guardedCodeDraw(material, 'h-bad', () => {})).toMatch(/did not compile on this device.*bad/);
		expect(blocked()['h-bad']).toMatch(/did not compile/);
		expect(journal()).not.toContain('h-bad');
	});
	it('blocks a draw past the first-frame box', () => {
		guard.shaderCodeGuardForTest.setFenceStuck(true);
		expect(guard.guardedCodeDraw({}, 'h-slow', () => {})).toMatch(/took more than/);
		expect(blocked()['h-slow']).toMatch(/took more than/);
	});
	it('clears the journal when the draw throws', () => {
		expect(() => guard.guardedCodeDraw({}, 'h-throw', () => { throw new Error('x'); })).toThrow('x');
		expect(journal()).not.toContain('h-throw');
	});
	// #1157 review follow-ups
	it('a bake variant the driver refuses says no to the bake only: the code stays on', () => {
		const material = {};
		globalRenderer.set(rendererWith(material, false));
		const why = guard.guardedCodeDraw(material, 'h-variant', () => {}, { variant: true });
		expect(why).toMatch(/could not be drawn for baking.*bad/);
		expect(blocked()['h-variant']).toBeUndefined();
		expect(guard.shaderCodeRefusal('h-variant')).toBe('');
		expect(journal()).not.toContain('h-variant');
	});
	it('the warm-up compile is journalled but not timed', () => {
		const material = {};
		globalRenderer.set(rendererWith(material));
		guard.shaderCodeGuardForTest.setFirstFrameMs(30);
		let warmJournalled = null;
		const why = guard.guardedCodeDraw(material, 'h-warm', () => {}, {
			warm: () => {
				warmJournalled = journal().includes('h-warm');
				const end = performance.now() + 60; // a compile longer than the box
				while (performance.now() < end);
			}
		});
		expect(warmJournalled).toBe(true);
		expect(why).toBe('');
		expect(blocked()['h-warm']).toBeUndefined();
	});
	it('a block from a bake draw reaches the live materials at once (the hash is handed on)', () => {
		/** @type {[string, string | undefined][]} */
		const heard = [];
		guard.startShaderCodeGuard((reason, hash) => heard.push([reason, hash]));
		guard.shaderCodeGuardForTest.setFenceStuck(true);
		guard.guardedCodeDraw({}, 'h-handoff', () => {});
		expect(heard.some(([reason, hash]) => hash === 'h-handoff' && /took more than/.test(reason))).toBe(true);
	});
});
