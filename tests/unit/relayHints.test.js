import { describe, it, expect, afterEach } from 'vitest';
import { cleanListing, validateWireMessage } from '../../src/lib/wireValidate.js';
import { setCallerListing, callerListing, withCallerListing, sayTool, takeProfileGap, noteProfileGap, UNLISTED_WORDS } from '../../src/lib/agent/toolFamilies.js';

// relay-hints-profile: a relayed call (control_simulation on the host) is answered for the asker's own tool list
afterEach(() => setCallerListing(null));

describe('cleanListing (wireValidate): strict, additive', () => {
	it('accepts a basic / compact listing', () => {
		expect(cleanListing({ profile: 'basic', tools: ['list_scene', 'set_light'] })).toEqual({ profile: 'basic', tools: ['list_scene', 'set_light'] });
		expect(cleanListing({ profile: 'compact', tools: [] })?.profile).toBe('compact');
	});
	it('drops unknown values: profile, shape, size, bad names', () => {
		for (const bad of [null, undefined, 'basic', [], 5, { profile: 'full', tools: [] }, { profile: 'x', tools: [] }, { profile: 'basic' }, { profile: 'basic', tools: 'a' }, { profile: 'basic', tools: new Array(501).fill('a') }])
			expect(cleanListing(bad)).toBeNull();
		expect(cleanListing({ profile: 'basic', tools: ['ok_tool', 5, 'a'.repeat(65), 'no spaces', '<b>', null] })?.tools).toEqual(['ok_tool']);
	});
	it('the request without or with a listing still passes the wire check; the ack takes a boolean gap only', () => {
		const req = { type: 'agentsimreq', id: 's1', action: 'start' };
		expect(validateWireMessage(req)).toBeTruthy();
		expect(validateWireMessage({ ...req, listing: { profile: 'basic', tools: ['a'] } })).toBeTruthy();
		const ack = { type: 'agentsimack', id: 's1', ok: false, error: 'x' };
		expect(validateWireMessage({ ...ack, gap: true })).toBeTruthy();
		expect(validateWireMessage({ ...ack, gap: 'yes' })).toBeFalsy();
	});
});

describe('withCallerListing: the filter around the host answer', () => {
	it('says the asker\'s wording inside, restores the page\'s own after, reports the gap', async () => {
		expect(sayTool('set_physics')).toBe('set_physics');
		const l = cleanListing({ profile: 'basic', tools: ['list_scene'] });
		const { value, gap } = await withCallerListing(l, async () => 'use ' + sayTool('set_physics') + ' or ' + sayTool('list_scene'));
		expect(value).toBe('use ' + UNLISTED_WORDS + ' or list_scene');
		expect(gap).toBe(true);
		expect(callerListing()).toBeNull();
		expect(sayTool('set_physics')).toBe('set_physics');
	});
	it('no listing: full wording, no gap; a throw still restores', async () => {
		expect(await withCallerListing(null, async () => sayTool('set_physics'))).toEqual({ value: 'set_physics', gap: false });
		const l = cleanListing({ profile: 'basic', tools: [] });
		await expect(withCallerListing(l, async () => { throw new Error('x'); })).rejects.toThrow('x');
		expect(callerListing()).toBeNull();
	});
	it('does not disturb the page\'s own pending gap, and noteProfileGap feeds takeProfileGap', async () => {
		takeProfileGap();
		noteProfileGap();
		await withCallerListing(cleanListing({ profile: 'basic', tools: [] }), async () => sayTool('x_tool'));
		expect(takeProfileGap()).toBe(true);
		expect(takeProfileGap()).toBe(false);
	});
});
