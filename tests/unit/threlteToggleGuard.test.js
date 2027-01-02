// @ts-nocheck
// The real @threlte/xr toggle through the vite transform: a start that hangs must not swallow every later press.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const { guardThrelteXrSource } = createRequire(import.meta.url)('../../scripts/guard-threlte-xr.cjs');
const FILE = new URL('../../node_modules/@threlte/xr/dist/lib/toggleXRSession.js', import.meta.url).pathname;
const src = readFileSync(FILE, 'utf8');

/** two presses: the first session's hand-over hangs and the session ends; does the second press ask again? */
async function presses(code) {
	const body = code.replace(/^import[^;]+;$/gm, '').replace('export const', 'const').replace('navigator.xr?.', 'device.');
	const sessions = [];
	const device = { requestSession: async () => { const s = new EventTarget(); sessions.push(s); return s; } };
	const manager = { setSession: () => (sessions.length === 1 ? new Promise(() => {}) : Promise.resolve()) };
	const toggle = new Function('lastSessionRequest', 'referenceSpaceType', 'session', 'xr', 'getXRSessionOptions', 'device', body + '\nreturn toggleXRSession;')(
		{}, {}, { current: undefined }, { current: manager }, (_, init) => init, device
	);
	const first = toggle('immersive-vr', {}, 'enter').catch((e) => e.message);
	await new Promise((r) => setTimeout(r));
	sessions[0].dispatchEvent(new Event('end'));
	await new Promise((r) => setTimeout(r));
	void toggle('immersive-vr', {}, 'enter').catch(() => {});
	await new Promise((r) => setTimeout(r));
	return { asked: sessions.length, first: await Promise.race([first, 'still hanging']) };
}

describe('toggleXRSession after a start that hung', () => {
	it('as shipped the second press does nothing (the premise)', async () => expect(await presses(src)).toEqual({ asked: 1, first: 'still hanging' }));
	it('guarded, the second press asks for a session', async () => {
		const res = guardThrelteXrSource(src, FILE);
		expect(res?.missing).toEqual([]);
		expect(await presses(res.code)).toEqual({ asked: 2, first: 'The session ended before it started.' });
	});
});
