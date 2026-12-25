// 141.2: a scene too big to write out shows the too-large toast instead of throwing out of the save.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { sessionTooLarge, MAX_SESSION_BYTES } from '../../src/lib/sessionSize.js';

/** what V8 throws when the JSON of a payload passes its string limit (~512 MB): the same type, without the 512 MB */
const pastTheStringLimit = { toJSON() { throw new RangeError('Invalid string length'); } };

describe('sessionTooLarge (141.2)', () => {
	it('a small payload fits', () => {
		expect(sessionTooLarge({ objects: [{ name: 'Box' }] })).toBe(false);
	});
	it('a payload over the 50 MB cap is too large (the shipped branch, unchanged)', () => {
		expect(sessionTooLarge({ blob: 'x'.repeat(MAX_SESSION_BYTES + 1) })).toBe(true);
	});
	it('a payload whose JSON cannot be built (RangeError) is too large, not an exception', () => {
		expect(() => sessionTooLarge({ objects: [pastTheStringLimit] })).not.toThrow();
		expect(sessionTooLarge({ objects: [pastTheStringLimit] })).toBe(true);
	});
	it('any other stringify fault still throws (a cycle is a bug, not a size)', () => {
		/** @type {any} */ const cyc = {};
		cyc.self = cyc;
		expect(() => sessionTooLarge(cyc)).toThrow(TypeError);
	});
});

describe('the save path uses it, and a failed backup never sweeps (141.2)', () => {
	// FORM-08: persistSession lives in sessionFormat.js, the share-or-stash and connect paths in sessionHandshake.js
	const src = readFileSync(new URL('../../src/lib/sessionFormat.js', import.meta.url), 'utf8');
	const handshake = readFileSync(new URL('../../src/lib/sessionHandshake.js', import.meta.url), 'utf8');
	it('persistSession gates on sessionTooLarge, not a bare JSON.stringify', () => {
		const body = src.slice(src.indexOf('async function persistSession('), src.indexOf('export async function saveSessionWithLibrary'));
		expect(body).toMatch(/if \(sessionTooLarge\(payload\)\) \{\s*showToast\(TOO_LARGE_TOAST\);\s*return null;/);
		expect(body).not.toMatch(/JSON\.stringify\(payload\)/);
	});
	it('stashAndJoin returns before sweepGateWork when the stash was not written', () => {
		const body = handshake.slice(handshake.indexOf('async function stashAndJoin('));
		const guard = body.search(/const payload = await saveBackup\(mine\.backupName\);[\s\S]*?if \(!payload\) \{[^}]*return;\s*\}/);
		expect(guard).toBeGreaterThan(-1);
		expect(guard).toBeLessThan(body.indexOf('sweepGateWork()'));
	});
	it('dismissAndJoin falls back to Disconnect (scene unchanged) when the backup was not written', () => {
		const body = handshake.slice(handshake.indexOf('async function dismissAndJoin('));
		const guard = body.search(/if \(!payload\) return disconnectFromDecision\(sender\);/);
		expect(guard).toBeGreaterThan(-1);
		expect(guard).toBeLessThan(body.indexOf('sweepGateWork()'));
	});
});
