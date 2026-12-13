import { describe, it, expect, afterEach } from 'vitest';
import { cleanListing, validateWireMessage } from '../../src/lib/wireValidate.js';
import { setCallerListing, callerListing, callListing, sayTool, takeProfileGap, noteProfileGap, UNLISTED_WORDS } from '../../src/lib/agent/toolFamilies.js';

// relay-hints-profile: a relayed call (control_simulation on the host) is answered for the asker's own tool list
afterEach(() => setCallerListing(null));

describe('cleanListing (wireValidate): strict, additive', () => {
	it('accepts a compact listing', () => {
		expect(cleanListing({ profile: 'compact', tools: ['list_scene', 'set_light'] })).toEqual({ profile: 'compact', tools: ['list_scene', 'set_light'] });
		expect(cleanListing({ profile: 'compact', tools: [] })?.profile).toBe('compact');
	});
	it('drops unknown values: profile, shape, size, bad names', () => {
		for (const bad of [null, undefined, 'compact', [], 5, { profile: 'full', tools: [] }, { profile: 'x', tools: [] }, { profile: 'basic', tools: [] }, { profile: 'compact' }, { profile: 'compact', tools: 'a' }, { profile: 'compact', tools: new Array(501).fill('a') }])
			expect(cleanListing(bad)).toBeNull();
		expect(cleanListing({ profile: 'compact', tools: ['ok_tool', 5, 'a'.repeat(65), 'no spaces', '<b>', null] })?.tools).toEqual(['ok_tool']);
	});
	it('the request without or with a listing still passes the wire check; the ack takes a boolean gap only', () => {
		const req = { type: 'agentsimreq', id: 's1', action: 'start' };
		expect(validateWireMessage(req)).toBeTruthy();
		expect(validateWireMessage({ ...req, listing: { profile: 'compact', tools: ['a'] } })).toBeTruthy();
		const ack = { type: 'agentsimack', id: 's1', ok: false, error: 'x' };
		expect(validateWireMessage({ ...ack, gap: true })).toBeTruthy();
		expect(validateWireMessage({ ...ack, gap: 'yes' })).toBeFalsy();
	});
});

describe('callListing: the asker\'s listing travels with the call (no shared swap)', () => {
	it('says the asker\'s wording, reports the gap, leaves the page\'s own listing alone', () => {
		const c = callListing(cleanListing({ profile: 'compact', tools: ['list_scene'] }));
		expect(c.sayTool('set_physics')).toBe(UNLISTED_WORDS);
		expect(c.sayTool('list_scene')).toBe('list_scene');
		expect(c.gap()).toBe(true);
		expect(callerListing()).toBeNull();
		expect(sayTool('set_physics')).toBe('set_physics');
	});
	it('no listing: full wording, no gap', () => {
		const c = callListing(null);
		expect(c.sayTool('set_physics')).toBe('set_physics');
		expect(c.gap()).toBe(false);
	});
	it('does not touch the page\'s pending gap', () => {
		takeProfileGap();
		noteProfileGap();
		callListing(cleanListing({ profile: 'compact', tools: [] })).sayTool('x_tool');
		expect(takeProfileGap()).toBe(true);
		expect(takeProfileGap()).toBe(false);
	});
	// flowTools.js cannot load in vitest (runes), so a stand-in with controlSimulationTool's shape: an async step, then a hint
	const tick = (/** @type {number} */ ms) => new Promise((r) => setTimeout(r, ms));
	const standIn = async (/** @type {number} */ ms, /** @type {any} */ ctx) => {
		const say = ctx ? ctx.sayTool : sayTool;
		await tick(ms); // toggleSimulation
		return 'use ' + say('set_physics');
	};
	it('two overlapping relayed calls (a short list, then full) each word the answer for their own caller', async () => {
		const short = callListing(cleanListing({ profile: 'compact', tools: ['list_scene'] }));
		const full = callListing(null);
		const [a, b] = await Promise.all([standIn(20, short), standIn(5, full)]);
		expect(a).toBe('use ' + UNLISTED_WORDS);
		expect(b).toBe('use set_physics');
		expect(short.gap()).toBe(true);
		expect(full.gap()).toBe(false);
		expect(callerListing()).toBeNull();
	});
	it('counterfactual: swapping the one shared listing around the async step mixes the two callers', async () => {
		const swapped = async (/** @type {any} */ l, /** @type {number} */ ms) => {
			setCallerListing(l);
			return standIn(ms, null);
		};
		const [a, b] = await Promise.all([swapped({ profile: 'compact', tools: ['list_scene'] }, 20), swapped(null, 5)]);
		expect(a).toBe('use set_physics'); // the short-list caller was answered in the full wording: the bug
		expect(b).toBe('use set_physics');
	});
});
