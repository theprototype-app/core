import { describe, it, expect } from 'vitest';
import {
	isObjectUuidList,
	OBJECT_UUIDS_MAX,
	isUuid,
	isFiniteArray,
	isVec3,
	isQuatOrEuler,
	sanitizeTransform,
	validateWireMessage,
	VALIDATORS
} from '../../src/lib/wireValidate.js';

// 27-I (audit L9) + 27-A. The wire validator is the one module in this batch whose whole
// job is deciding what a hostile peer may hand the appliers, and it imports NOTHING — so
// it is exactly what a unit layer is for: no browser, no peer, no scene.

describe('shape predicates', () => {
	it('accepts a plausible uuid and rejects the rest', () => {
		expect(isUuid('2bfe3770-7caa-4037-87ee-ca9c557993a7')).toBe(true);
		expect(isUuid('')).toBe(false);
		expect(isUuid(null)).toBe(false);
		expect(isUuid(42)).toBe(false);
		expect(isUuid('x'.repeat(65))).toBe(false); // unbounded strings are not identifiers
	});

	it('treats NaN and Infinity as NOT numbers, which is the whole point', () => {
		expect(isVec3([1, 2, 3])).toBe(true);
		expect(isVec3([1, 2, NaN])).toBe(false);
		expect(isVec3([1, 2, Infinity])).toBe(false);
		expect(isVec3([1, 2])).toBe(false);
		expect(isVec3('1,2,3')).toBe(false);
		expect(isFiniteArray([1, 2, 3, 4], 4)).toBe(true);
		expect(isFiniteArray([1, 2, 3], 4)).toBe(false);
	});

	it('takes a rotation as either an Euler triple or a quaternion', () => {
		expect(isQuatOrEuler([0, 0, 0])).toBe(true);
		expect(isQuatOrEuler([0, 0, 0, 1])).toBe(true);
		expect(isQuatOrEuler([0, 0])).toBe(false);
		// three's Euler.toArray() carries the order: every gizmo/drop move is sent this way
		expect(isQuatOrEuler([0.1, 0.2, 0.3, 'XYZ'])).toBe(true);
		expect(isQuatOrEuler([0.1, 0.2, NaN, 'XYZ'])).toBe(false);
		expect(isQuatOrEuler([0.1, 0.2, 0.3, 'nope'])).toBe(false);
		expect(validateWireMessage({ type: 'move', uuid: '6c4c8a2e-1111-4a2b-9c3d-0123456789ab', pos: [0, 1, 0], rot: [0, 0.5, 0, 'XYZ'], scale: [1, 1, 1] })).toBe(true);
	});
});

describe('validateWireMessage', () => {
	it('ALLOWS a type it has never heard of — the additive rule', () => {
		// A peer one release ahead sends types this table cannot know. Rejecting them on
		// shape would make every forward-compatible message a dropped message.
		expect(validateWireMessage({ type: 'something-from-2027', whatever: true })).toBe(true);
	});

	it('refuses the structural messages whose appliers would throw', () => {
		expect(validateWireMessage({ type: 'hosts', hosts: 'not-an-array' })).toBe(false);
		expect(validateWireMessage({ type: 'hosts', hosts: ['a', 'b'] })).toBe(true);
		expect(validateWireMessage({ type: 'userdata', userdata: 'nope' })).toBe(false);
		expect(validateWireMessage({ type: 'locked', lockeditems: {} })).toBe(false);
	});

	it('refuses a transform that would poison the matrix', () => {
		const good = { type: 'move', uuid: 'abc', pos: [1, 2, 3], rot: [0, 0, 0], scale: [1, 1, 1] };
		expect(validateWireMessage(good)).toBe(true);
		expect(validateWireMessage({ ...good, pos: [NaN, 2, 3] })).toBe(false);
		expect(validateWireMessage({ ...good, scale: [1, 1] })).toBe(false);
		expect(validateWireMessage({ ...good, uuid: 123 })).toBe(false);
	});

	it('31: a nodetrigger may carry a finite place, and nothing else there', () => {
		expect(validateWireMessage({ type: 'nodetrigger', id: 'n1', t: 12.5 })).toBe(true); // every pre-31 pulse
		expect(validateWireMessage({ type: 'nodetrigger', id: 'n1', t: 12.5, held: 1 })).toBe(true); // 2.0-int: a held re-stamp
		expect(validateWireMessage({ type: 'nodetrigger', id: 'n1', t: 12.5, held: 'yes' })).toBe(false);
		expect(validateWireMessage({ type: 'nodetrigger', id: 'n1', t: 12.5, at: [0, 1.2, -0.4] })).toBe(true);
		expect(validateWireMessage({ type: 'nodetrigger', id: 'n1', t: 12.5, at: [0, NaN, 1] })).toBe(false);
		expect(validateWireMessage({ type: 'nodetrigger', id: 'n1', t: 12.5, at: [0, 1] })).toBe(false);
		expect(validateWireMessage({ type: 'nodetrigger', id: 7, t: 12.5 })).toBe(false);
	});

	it('36 X6: a nodetrigger may carry the contact\'s other body (a uuid, or empty for the ground)', () => {
		const other = '2bfe3770-7caa-4037-87ee-ca9c557993a7';
		expect(validateWireMessage({ type: 'nodetrigger', id: 'n1', t: 1, other })).toBe(true);
		expect(validateWireMessage({ type: 'nodetrigger', id: 'n1', t: 1, other: '' })).toBe(true);
		expect(validateWireMessage({ type: 'nodetrigger', id: 'n1', t: 1, other: null })).toBe(true);
		expect(validateWireMessage({ type: 'nodetrigger', id: 'n1', t: 1, other: 'x'.repeat(100) })).toBe(false); // isUuid is plausibility, not a format check
		expect(validateWireMessage({ type: 'nodetrigger', id: 'n1', t: 1, other: { evil: true } })).toBe(false);
	});

	it('cannot itself be made to throw by a hostile shape', () => {
		// a validator that throws IS a rejection, never an escape into the dispatcher
		const nasty = {
			type: 'move',
			get uuid() {
				throw new Error('boom');
			}
		};
		expect(() => validateWireMessage(nasty)).not.toThrow();
		expect(validateWireMessage(nasty)).toBe(false);
	});

	it('has no validator that rejects its own well-formed message', () => {
		// a cheap guard against a typo in the table silently dropping a whole domain
		const samples = {
			hosts: { hosts: [] },
			userdata: { userdata: [] },
			locked: { lockeditems: [] },
			delete: { uuid: 'a' },
			disconnected: { peerId: 'a' },
			atscene: { peerId: 'a' },
			assetchunk: { hash: 'h', seq: 0 },
			assetstart: { hash: 'h', chunks: 2, size: 10 }
		};
		for (const [type, body] of Object.entries(samples))
			expect(validateWireMessage({ type, ...body }), type).toBe(true);
		expect(Object.keys(VALIDATORS).length).toBeGreaterThan(20);
	});
});

describe('sanitizeTransform', () => {
	const current = { pos: [9, 9, 9], rot: [1, 1, 1], scale: [2, 2, 2] };

	it('keeps the current value for each non-finite component, and says it repaired', () => {
		const out = sanitizeTransform([NaN, 5, 6], [0, 0, 0], [1, 1, 1], current);
		// null is a REAL answer from this function (nothing usable at all), so assert it
		// away first — the test should state which case it is in, not assume one.
		expect(out).not.toBeNull();
		expect(out?.pos).toEqual([9, 5, 6]); // the broken axis falls back, the good ones apply
		expect(out?.repaired).toBe(true);
	});

	it('reports no repair when everything is finite', () => {
		const out = sanitizeTransform([1, 2, 3], [0, 0, 0], [1, 1, 1], current);
		expect(out).not.toBeNull();
		expect(out?.repaired).toBe(false);
		expect(out?.pos).toEqual([1, 2, 3]);
	});

	it('returns null when there is nothing usable at all', () => {
		expect(sanitizeTransform(undefined, undefined, undefined, current)).toBe(null);
	});
});

describe('nodesync (36-sim)', () => {
	it('accepts the NUMBER hash graphHash() sends (it was rejected since 27-A)', () => {
		expect(validateWireMessage({ type: 'nodesync', peerId: 'a', hash: 2873119002, count: 5 })).toBe(true);
		expect(validateWireMessage({ type: 'nodesync', peerId: 'a', hash: 'abc', count: 5 })).toBe(true);
		expect(validateWireMessage({ type: 'nodesync', peerId: 'a', hash: NaN, count: 5 })).toBe(false);
		expect(validateWireMessage({ type: 'nodesync', peerId: 'a', hash: {}, count: 5 })).toBe(false);
	});
});

describe('37: camera presence extras', () => {
	const base = { type: 'camera', peerId: 'a', position: [0, 1.7, 0], rotation: [0, 0, 0] };
	it('an older peer (no extras) and a walker / knocked-off peer all pass', () => {
		expect(validateWireMessage(base)).toBe(true);
		expect(validateWireMessage({ ...base, feet: 0.25 })).toBe(true);
		expect(validateWireMessage({ ...base, feet: 0, knocked: 1 })).toBe(true);
		expect(validateWireMessage({ ...base, knocked: 0 })).toBe(true);
	});
	it('a malformed extra is refused', () => {
		expect(validateWireMessage({ ...base, feet: 'floor' })).toBe(false);
		expect(validateWireMessage({ ...base, feet: Infinity })).toBe(false);
		expect(validateWireMessage({ ...base, knocked: true })).toBe(false);
		expect(validateWireMessage({ ...base, knocked: 2 })).toBe(false);
	});
});

describe('57 M1: objectParameters clipRefs', () => {
	const uuid = '2bfe3770-7caa-4037-87ee-ca9c557993a7';
	const ok = (/** @type {any} */ clipRefs) => validateWireMessage({ type: 'objectParameters', parameter: 'clipRefs', uuid, clipRefs });
	it('accepts a short array of {hash, name} (empty = all removed)', () => {
		expect(ok([{ hash: 'ab'.repeat(32), name: 'Walk' }])).toBe(true);
		expect(ok([])).toBe(true);
	});
	it('rejects anything else', () => {
		expect(ok(null)).toBe(false);
		expect(ok({ hash: 'x', name: 'y' })).toBe(false);
		expect(ok([{ hash: 7, name: 'Walk' }])).toBe(false);
		expect(ok([{ hash: 'ab', name: 'n'.repeat(201) }])).toBe(false);
		expect(ok(Array.from({ length: 65 }, () => ({ hash: 'ab', name: 'x' })))).toBe(false);
		expect(validateWireMessage({ type: 'objectParameters', parameter: 'clipRefs', uuid: '', clipRefs: [] })).toBe(false);
	});
});

describe('98 P1: scenebake', () => {
	it('takes a record or a clear on a finite stamp, and nothing else', () => {
		expect(validateWireMessage({ type: 'scenebake', record: { full: { hash: 'x' } }, changedAt: 5 })).toBe(true);
		expect(validateWireMessage({ type: 'scenebake', record: null, changedAt: 6 })).toBe(true);
		expect(validateWireMessage({ type: 'scenebake', record: [], changedAt: 6 })).toBe(false);
		expect(validateWireMessage({ type: 'scenebake', record: 'x', changedAt: 6 })).toBe(false);
		expect(validateWireMessage({ type: 'scenebake', record: null, changedAt: 'soon' })).toBe(false);
		expect(validateWireMessage({ type: 'scenebake', changedAt: 6 })).toBe(false);
	});
});

describe('object: the glTF form names one id per node', () => {
	const U = '6f1c2f0e-8a57-4d55-9a0e-3d0a4a8f6b11';
	const V = '0b7f6c1a-2f43-4e8e-8d52-9e1c5a7d3c22';
	const msg = (/** @type {any} */ uuids) => ({ type: 'object', element: { asset: { version: '2.0' } }, uuids });

	it('takes what every sender sends', () => {
		expect(validateWireMessage(msg([U]))).toBe(true);
		expect(validateWireMessage(msg([U, V]))).toBe(true);
		expect(isObjectUuidList(Array.from({ length: OBJECT_UUIDS_MAX }, (_, i) => 'id-' + i))).toBe(true);
	});

	it('refuses a value that is not a list of id strings', () => {
		for (const bad of ['abcd', 7, true, {}, { 0: U, length: 1 }, [], [null], [undefined], [7], [{ a: 1 }], [[U]], [''], ['x'.repeat(65)], [U, null]])
			expect(validateWireMessage(msg(bad)), JSON.stringify(bad)).toBe(false);
	});

	it('refuses a hole, a repeat and a list past the cap', () => {
		const holed = [U, V];
		delete holed[0];
		expect(validateWireMessage(msg(holed))).toBe(false);
		expect(validateWireMessage(msg(new Array(3)))).toBe(false);
		expect(validateWireMessage(msg([U, U]))).toBe(false);
		expect(validateWireMessage(msg(Array.from({ length: OBJECT_UUIDS_MAX + 1 }, (_, i) => 'id-' + i)))).toBe(false);
	});

	it('refuses odd keys and array look-alikes', () => {
		expect(validateWireMessage(msg(JSON.parse('{"__proto__":{"0":"zz"},"length":1}')))).toBe(false);
		const sub = Object.assign(Object.create(Array.prototype), { 0: U, length: 1 });
		expect(validateWireMessage(msg(sub))).toBe(false);
		const extra = Object.assign([U], { length: 1, constructor: null });
		expect(validateWireMessage(msg(extra))).toBe(true); // a real array of one id is still one id
	});

	it('no list at all is still the other form, judged by the object schema', () => {
		expect(validateWireMessage({ type: 'object', element: { object: { type: 'Group', children: [] } } })).toBe(true);
		expect(validateWireMessage({ type: 'object', element: { object: { type: 'Group', children: [] } }, uuids: null })).toBe(true);
		expect(validateWireMessage({ type: 'object', uuids: [U] })).toBe(false);
	});

	it('random shapes: never throws, and a pass is always a list of distinct id strings', () => {
		let seed = 0x5eed1234;
		const rnd = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
		const atoms = [undefined, null, 0, -1, 1.5, NaN, Infinity, '', 'a', U, V, 'x'.repeat(65), true, false, {}, [], { length: 2 }, { 0: U }, [U], Symbol.iterator.toString()];
		/** @returns {any} */
		const gen = (/** @type {number} */ depth) => {
			const r = rnd();
			if (depth > 2 || r < 0.45) return atoms[Math.floor(rnd() * atoms.length)];
			if (r < 0.85) {
				const a = Array.from({ length: Math.floor(rnd() * 5) }, () => gen(depth + 1));
				if (rnd() < 0.15) a.length += 2;
				return a;
			}
			const o = /** @type {any} */ ({});
			for (let i = Math.floor(rnd() * 4); i > 0; i--) o[['0', '1', 'length', 'uuids', 'constructor'][Math.floor(rnd() * 5)]] = gen(depth + 1);
			return o;
		};
		let passed = 0;
		for (let i = 0; i < 4000; i++) {
			const uuids = gen(0);
			let ok = false;
			expect(() => (ok = validateWireMessage(msg(uuids)))).not.toThrow();
			if (uuids == null) continue; // the other form
			if (!ok) continue;
			passed++;
			expect(Array.isArray(uuids)).toBe(true);
			expect(uuids.length).toBeGreaterThan(0);
			for (let k = 0; k < uuids.length; k++) expect(typeof uuids[k] === 'string' && uuids[k].length > 0 && uuids[k].length <= 64).toBe(true);
			expect(new Set(uuids).size).toBe(uuids.length);
		}
		expect(passed).toBeGreaterThan(20);
	});
});
