// Library sharing hardening: a file an app brings into the library follows the same rule as a file a person adds.
import { describe, it, expect } from 'vitest';
import { broughtVerdict } from '../../src/lib/broughtFilesCore.js';
import { broughtSentence, broughtIsShared } from '../../src/lib/ai/broughtSentence.js';

const SETTINGS = ['ask', 'always', 'never'];

describe('library sharing hardening: the rule for a brought file', () => {
	it('a file the person marked "not shared" stays so, whatever the setting, the folder or the session', () => {
		for (const setting of SETTINGS)
			for (const folderShared of [true, false])
				for (const inSession of [true, false]) expect(broughtVerdict({ share: 'no', setting, folderShared, inSession })).toBe('kept');
	});
	it('a file that is already shared stays shared and nothing is decided again', () => {
		for (const setting of SETTINGS) {
			expect(broughtVerdict({ share: 'mine', setting, inSession: true })).toBe('shared');
			expect(broughtVerdict({ share: 'peer', setting, inSession: true })).toBe('shared');
		}
	});
	it('never: the file stays on this device, in a session or not', () => {
		expect(broughtVerdict({ setting: 'never', inSession: true })).toBe('local');
		expect(broughtVerdict({ setting: 'never', inSession: false })).toBe('local');
	});
	it('ask: the person is asked while a session is open; with no session there is nobody to share with', () => {
		expect(broughtVerdict({ setting: 'ask', inSession: true })).toBe('ask');
		expect(broughtVerdict({ setting: 'ask', inSession: false })).toBe('local');
	});
	it('always: the file is shared', () => {
		expect(broughtVerdict({ setting: 'always', inSession: true })).toBe('share');
		expect(broughtVerdict({ setting: 'always', inSession: false })).toBe('share');
	});
	it('a folder the person shares shares what lands in it, as it does for a file they add', () => {
		for (const setting of SETTINGS) expect(broughtVerdict({ setting, folderShared: true, inSession: true })).toBe('share');
	});
	it('a setting or a flag this build cannot read is never permission to share', () => {
		expect(broughtVerdict({ setting: undefined, inSession: true })).toBe('ask');
		expect(broughtVerdict({ setting: 'everything', inSession: true })).toBe('ask');
		expect(broughtVerdict({ setting: 'everything', inSession: false })).toBe('local');
		expect(broughtVerdict({ share: 'later', setting: 'always', folderShared: true, inSession: true })).toBe('local');
	});
	it('no verdict but share and shared lets the bytes be pushed', () => {
		expect(['kept', 'shared', 'share', 'ask', 'local'].filter(broughtIsShared)).toEqual(['shared', 'share']);
	});
});

describe('library sharing hardening: what the answer says', () => {
	it('each outcome reads as one plain sentence', () => {
		expect(broughtSentence(['share'])).toBe('Shared with the session.');
		expect(broughtSentence(['shared'])).toBe('Shared with the session.');
		expect(broughtSentence(['local'])).toMatch(/stays on this device/);
		expect(broughtSentence(['ask'])).toMatch(/Waiting for the person/);
		expect(broughtSentence(['kept'])).toMatch(/Not shared/);
	});
	it('a shared answer never reads as not shared, and a waiting or local one never as shared', () => {
		expect(broughtSentence(['share', 'shared'])).toBe('Shared with the session.');
		for (const v of ['local', 'ask', 'kept']) expect(broughtSentence([v]).startsWith('Shared')).toBe(false);
	});
	it('a mix names the least shared outcome first and counts the rest', () => {
		const s = broughtSentence(['share', 'kept', 'ask']);
		expect(s).toMatch(/^Not shared/);
		expect(s).toMatch(/2 other files of this call: shared, waiting/);
		expect(broughtSentence(['ask', 'share'])).toMatch(/^Waiting for the person.*1 other file of this call: shared/);
	});
	it('nothing decided reads as local', () => {
		expect(broughtSentence([])).toMatch(/stays on this device/);
	});
});
