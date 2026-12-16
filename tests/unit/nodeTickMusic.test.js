// NODE-01 Music: the effect apply of `deviceparam` and `notetrigger` lives on the definition (`tick`), not in
// flowRuntime's applyAnimation chain. The bodies moved verbatim; these rows pin what they do with a stub `rt`.
import { describe, test, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { nodeTickOf, nodeDef } from '../../src/lib/nodes/index.js';

/** a stub of the runtime helpers a music tick reaches @param {any} [over] */
function stubRt(over = {}) {
	/** @type {any[]} */
	const calls = [];
	const devices = {
		deviceSpec: () => ({ params: [{ key: 'cutoff', min: 0, max: 1 }] }),
		previewDeviceParams: (/** @type {any[]} */ ...a) => calls.push(['param', ...a]),
		noteDevice: (/** @type {any[]} */ ...a) => calls.push(['note', ...a])
	};
	let stamp = /** @type {any} */ (null);
	const rt = {
		audioDevicesRef: devices,
		triggerStampFor: () => stamp,
		sessionNow: () => 3 * 86400000 + 5000,
		// sound-nodes-a: the beat look-ahead, snap and read-at-moment helpers (inert here)
		stampWall: (/** @type {number} */ s) => 3 * 86400000 + s * 1000,
		upcomingBeatStamp: () => null,
		snapStamp: (/** @type {number} */ s) => s,
		inputAt: () => undefined,
		...over
	};
	return { rt, calls, setStamp: (/** @type {any} */ s) => (stamp = s) };
}

describe('NODE-01 Music: the apply lives on the definition', () => {
	test('the two music effects carry a tick; the value nodes do not', () => {
		expect(typeof nodeTickOf('deviceparam')).toBe('function');
		expect(typeof nodeTickOf('notetrigger')).toBe('function');
		expect(nodeTickOf('devicelevel')).toBeUndefined();
		expect(nodeTickOf('transportbeat')).toBeUndefined();
		expect(nodeDef('deviceparam')?.group ?? 'Music').toBe('Music');
	});
	test('flowRuntime no longer names a music type (one family per PR: the chain shrinks)', () => {
		const src = readFileSync(new URL('../../src/lib/flowRuntime.js', import.meta.url), 'utf8');
		expect(src).not.toMatch(/'deviceparam'|'notetrigger'|noteTriggerStamps/);
		expect(src).toMatch(/nodeTickOf\(anim\.type\)/);
	});
});

describe('NODE-01 Music: deviceparam tick', () => {
	const tick = /** @type {any} */ (nodeTickOf('deviceparam'));
	const device = () => ({ uuid: 'o1', userData: { device: { kind: 'synth', params: { cutoff: 0.5 } } } });
	test('clamps to the param range and writes locally, never broadcast', () => {
		const { rt, calls } = stubRt();
		tick({ id: 'n1' }, { object: device(), data: { key: ' cutoff ', value: -0.4 } }, rt);
		expect(calls).toEqual([['param', 'o1', { cutoff: 0 }, { broadcast: false, poke: false }]]);
	});
	test('an unchanged value, no key, no device or a non-number writes nothing', () => {
		const { rt, calls } = stubRt();
		tick({ id: 'n1' }, { object: device(), data: { key: 'cutoff', value: 0.5 } }, rt);
		tick({ id: 'n1' }, { object: device(), data: { key: '', value: 0.2 } }, rt);
		tick({ id: 'n1' }, { object: { uuid: 'o2', userData: {} }, data: { key: 'cutoff', value: 0.2 } }, rt);
		tick({ id: 'n1' }, { object: device(), data: { key: 'cutoff', value: '0.2' } }, rt);
		expect(calls).toEqual([]);
	});
	test('before the audio devices import lands it does nothing', () => {
		const { rt } = stubRt({ audioDevicesRef: null });
		expect(() => tick({ id: 'n1' }, { object: device(), data: { key: 'cutoff', value: 0.2 } }, rt)).not.toThrow();
	});
});

describe('NODE-01 Music: notetrigger tick', () => {
	const tick = /** @type {any} */ (nodeTickOf('notetrigger'));
	const obj = { uuid: 'o1', userData: {} };
	test('first sight seeds the standing stamp (a late joiner replays nothing), then one note per new stamp', () => {
		const { rt, calls, setStamp } = stubRt();
		setStamp(12);
		tick({ id: 'nt-a' }, { object: obj, data: { note: 64, velocity: 0.5 }, ctx: {} }, rt);
		expect(calls).toEqual([]);
		tick({ id: 'nt-a' }, { object: obj, data: { note: 64, velocity: 0.5 }, ctx: {} }, rt);
		expect(calls).toEqual([]);
		setStamp(13.5);
		tick({ id: 'nt-a' }, { object: obj, data: { note: 64, velocity: 0.5 }, ctx: {} }, rt);
		tick({ id: 'nt-a' }, { object: obj, data: { note: 64, velocity: 0.5 }, ctx: {} }, rt);
		expect(calls).toEqual([['note', 'o1', { note: 64, velocity: 0.5, at: 3 * 86400000 + 13500 }, { replicate: false }]]);
	});
	test('a live first pulse after a seeded "none" still fires; bad note and velocity fall back', () => {
		const { rt, calls, setStamp } = stubRt();
		tick({ id: 'nt-b' }, { object: obj, data: {}, ctx: {} }, rt);
		setStamp(2);
		tick({ id: 'nt-b' }, { object: obj, data: { note: 'x', velocity: '1' }, ctx: {} }, rt);
		expect(calls).toEqual([['note', 'o1', { note: 60, velocity: 0.9, at: 3 * 86400000 + 2000 }, { replicate: false }]]);
	});
});

describe('sound-nodes-a: notetrigger on the beat', () => {
	const tick = /** @type {any} */ (nodeTickOf('notetrigger'));
	const obj = { uuid: 'o1', userData: {} };
	const at = (/** @type {number} */ s) => 3 * 86400000 + s * 1000;
	test('a beat source is played AHEAD with the exact beat time, and not again when its stamp lands', () => {
		let next = /** @type {number|null} */ (null);
		const { rt, calls, setStamp } = stubRt({ upcomingBeatStamp: () => next });
		setStamp(10);
		tick({ id: 'nt-c' }, { object: obj, data: { note: 62 }, ctx: {} }, rt); // seed
		next = 10.5; // the next beat is inside the look-ahead window
		tick({ id: 'nt-c' }, { object: obj, data: { note: 62 }, ctx: {} }, rt);
		tick({ id: 'nt-c' }, { object: obj, data: { note: 62 }, ctx: {} }, rt); // same beat again: no second note
		expect(calls.map((c) => c[2].at)).toEqual([at(10.5)]);
		next = null;
		setStamp(10.5); // the beat itself arrives on the stamp log
		tick({ id: 'nt-c' }, { object: obj, data: { note: 62 }, ctx: {} }, rt);
		expect(calls.length).toBe(1);
		setStamp(10.8); // a pulse from another source (a click) still plays
		tick({ id: 'nt-c' }, { object: obj, data: { note: 62 }, ctx: {} }, rt);
		expect(calls.map((c) => c[2].at)).toEqual([at(10.5), at(10.8)]);
	});
	test('snap moves a pulse to the grid point the runtime answers', () => {
		const { rt, calls, setStamp } = stubRt({ snapStamp: (/** @type {number} */ s, /** @type {string} */ snap) => (snap === 'beat' ? Math.ceil(s) : s) });
		tick({ id: 'nt-d' }, { object: obj, data: { snap: 'beat' }, ctx: {} }, rt);
		setStamp(4.2);
		tick({ id: 'nt-d' }, { object: obj, data: { snap: 'beat' }, ctx: {} }, rt);
		expect(calls[0][2].at).toBe(at(5));
	});
	test('a wired note is read AT the note moment, not at this frame', () => {
		/** @type {any[]} */
		const reads = [];
		const { rt, calls, setStamp } = stubRt({
			inputAt: (/** @type {string} */ _id, /** @type {string} */ handle, /** @type {number} */ t) => (reads.push([handle, t]), handle === 'note' ? 70 : undefined)
		});
		tick({ id: 'nt-e' }, { object: obj, data: { note: 60 }, ctx: {} }, rt);
		setStamp(7.25);
		tick({ id: 'nt-e' }, { object: obj, data: { note: 60 }, ctx: {} }, rt);
		expect(calls[0][2].note).toBe(70);
		expect(reads).toContainEqual(['note', 7.25]);
	});
});
