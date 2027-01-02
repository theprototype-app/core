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
		expect(validateWireMessage({ ...base, wings: 2 })).toBe(true);
		for (const wings of [-1, 1.5, 100, '2', null]) expect(validateWireMessage({ ...base, wings })).toBe(false);
	});
});

describe('57 M1: objectparams clipRefs', () => {
	const uuid = '2bfe3770-7caa-4037-87ee-ca9c557993a7';
	const ok = (/** @type {any} */ clipRefs) => validateWireMessage({ type: 'objectparams', parameter: 'clipRefs', uuid, clipRefs });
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
		expect(validateWireMessage({ type: 'objectparams', parameter: 'clipRefs', uuid: '', clipRefs: [] })).toBe(false);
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

// Q10 part 2 + the mesh feature stack: the new mesh fields at the wire check. `rev` / `on` / `edges` are optional on
// `meshgeo`, `meshnewer` is its own small message, `revs` rides `object`, `subdiv` is an object parameter.
describe('mesh revision fields: meshgeo rev / on / edges, meshnewer, object revs, subdiv', () => {
	const uuid = '0b0e7a52-3c1f-4d0a-9a53-1f0c2d3e4f5a';
	const CEIL = 2 ** 31;
	const geo = { type: 'meshgeo', uuid, positions: new Float32Array(9).buffer };
	const notice = { type: 'meshnewer', uuid, rev: 4, by: 'peerA' };
	const object = { type: 'object', element: {}, uuids: [uuid] };
	const check = (/** @type {any} */ m) => validateWireMessage(m);

	it('meshgeo: no stamp or a whole one; rev is a whole number 1..2^31, on is a short string', () => {
		for (const good of [{}, { rev: 1 }, { rev: CEIL, on: '' }, { rev: 3, on: 'peerA' }, { rev: 3, on: 'x'.repeat(64) }]) expect(check({ ...geo, ...good }), JSON.stringify(good)).toBe(true);
		for (const rev of [0, -1, 1.5, CEIL + 1, 2 ** 40, 2 ** 53, '3', NaN, Infinity, null, [3], {}, true]) expect(check({ ...geo, rev }), 'rev ' + String(rev)).toBe(false);
		for (const on of [7, null, 'x'.repeat(65), ['a'], {}, true]) expect(check({ ...geo, rev: 1, on }), 'on ' + JSON.stringify(on)).toBe(false);
	});

	it('meshgeo: a valid stamp does not excuse the rest (uuid and the triangle list stay strict)', () => {
		const stamp = { rev: 2, on: 'peerA' };
		expect(check({ ...geo, ...stamp, uuid: 5 })).toBe(false);
		expect(check({ ...geo, ...stamp, uuid: 'x'.repeat(65) })).toBe(false);
		expect(check({ ...geo, ...stamp, positions: [0, 1, 2] }), 'a ragged list').toBe(false);
		expect(check({ ...geo, ...stamp, positions: [0, 0, 0, 1, 0, 0, 0, NaN, 0] }), 'a non-finite number').toBe(false);
		expect(check({ ...geo, ...stamp, positions: new ArrayBuffer(35) }), 'a ragged buffer').toBe(false);
		expect(check({ ...geo, ...stamp, positions: undefined })).toBe(false);
	});

	it('meshgeo edges: absent, null (cleared) or a record; no other type', () => {
		for (const edges of [undefined, null, { at: [0], val: [1] }, { at: new Uint32Array(1).buffer, val: new Uint16Array(1).buffer }]) expect(check({ ...geo, edges }), String(edges)).toBe(true);
		for (const edges of ['x', 7, true, false, 0, [1, 2]]) expect(check({ ...geo, edges }), JSON.stringify(edges)).toBe(false);
	});

	it('meshnewer: a uuid, a rev in 1..2^31 and a short author, all three required', () => {
		expect(check(notice)).toBe(true);
		expect(check({ ...notice, rev: CEIL, by: '' })).toBe(true);
		for (const rev of [0, -4, 1.5, CEIL + 1, 2 ** 40, 2 ** 53, '4', NaN, Infinity, null, undefined, [4]]) expect(check({ ...notice, rev }), 'rev ' + String(rev)).toBe(false);
		for (const by of [3, null, undefined, 'x'.repeat(65), ['a'], {}]) expect(check({ ...notice, by }), 'by ' + JSON.stringify(by)).toBe(false);
		for (const id of [5, '', 'x'.repeat(65), null, undefined, [uuid]]) expect(check({ ...notice, uuid: id }), 'uuid ' + JSON.stringify(id)).toBe(false);
	});

	it('object revs: absent, or a plain record of uuid -> [n, by]', () => {
		for (const revs of [undefined, {}, { [uuid]: [1, 'peerA'] }, { [uuid]: [0, ''] }, { [uuid]: [CEIL, 'p'], other: [2, 'x'.repeat(64)] }]) expect(check({ ...object, revs }), JSON.stringify(revs)).toBe(true);
		for (const revs of [null, [1], [[1, 'a']], 'x', 7, true]) expect(check({ ...object, revs }), 'revs ' + JSON.stringify(revs)).toBe(false);
	});

	it('object revs: every entry is checked (n whole and in range, by short, exactly two items; 0 only with no author)', () => {
		const bad = [[0, 'peerA'], [1], [1, 'a', 2], [], [1.5, 'a'], [-1, 'a'], [CEIL + 1, 'a'], [2 ** 40, 'x'], ['1', 'a'], [NaN, 'a'], [1, 7], [1, null], [1, 'x'.repeat(65)], { 0: 1, 1: 'a' }, null, 3, 'ab'];
		for (const entry of bad) expect(check({ ...object, revs: { [uuid]: entry } }), JSON.stringify(entry)).toBe(false);
		expect(check({ ...object, revs: { [uuid]: [1, 'a'], other: [0, 'peerA'] } }), 'one bad entry refuses the message').toBe(false);
	});

	it('object revs: keys are uuids, own, and never a prototype name; the list is capped', () => {
		expect(check({ ...object, revs: { '': [1, 'a'] } })).toBe(false);
		expect(check({ ...object, revs: { ['x'.repeat(65)]: [1, 'a'] } })).toBe(false);
		expect(check({ ...object, revs: JSON.parse('{"__proto__":[1,"a"]}') }), 'an own __proto__ key').toBe(false);
		expect(check({ ...object, revs: { constructor: [1, 'a'] } })).toBe(false);
		expect(check({ ...object, revs: { prototype: [1, 'a'] } })).toBe(false);
		expect(check({ ...object, revs: Object.create({ [uuid]: [1, 'a'] }) }), 'an inherited entry').toBe(false);
		expect(check({ ...object, revs: new Map([[uuid, [1, 'a']]]) }), 'not a plain record').toBe(false);
		/** @type {Record<string, [number, string]>} */
		const many = {};
		for (let i = 0; i <= 100_000; i++) many['u' + i] = [1, 'a'];
		expect(check({ ...object, revs: many }), '100 001 entries').toBe(false);
		delete many.u0;
		expect(check({ ...object, revs: many }), '100 000 entries').toBe(true);
		expect(/** @type {any} */ ({}).a, 'nothing was written to the shared prototype').toBe(undefined);
	});

	it('object revs do not excuse the rest of an object message', () => {
		expect(check({ type: 'object', revs: { [uuid]: [1, 'a'] }, uuids: [uuid] }), 'no element').toBe(false);
		expect(check({ type: 'object', element: 'x', revs: { [uuid]: [1, 'a'] } }), 'the JSON form still takes the schema verdict').toBe(false);
	});

	it('subdiv parameter: null (off) or levels 0..3 with an optional uv mode', () => {
		const sub = (/** @type {any} */ subdiv, id = uuid) => check({ type: 'objectparams', parameter: 'subdiv', uuid: id, subdiv });
		for (const good of [null, { levels: 0 }, { levels: 1 }, { levels: 3, uv: 'linear' }, { levels: 2, uv: 'smooth' }]) expect(sub(good), JSON.stringify(good)).toBe(true);
		for (const bad of [undefined, 3, 'x', [], [2], {}, { levels: 4 }, { levels: -1 }, { levels: 1.5 }, { levels: '2' }, { levels: NaN }, { levels: 2, uv: 'sharp' }, { levels: 2, uv: 1 }, { levels: 2, uv: null }]) expect(sub(bad), JSON.stringify(bad)).toBe(false);
		expect(sub({ levels: 2 }, '')).toBe(false);
		expect(sub({ levels: 2 }, /** @type {any} */ (7))).toBe(false);
	});

	it('fuzz: no mix of stamp values throws, and what passes is in range', () => {
		let seed = 0x880;
		const rnd = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32);
		const pool = [undefined, null, 0, 1, 2, 64, CEIL, CEIL + 1, 2 ** 53, -1, 1.5, NaN, Infinity, '', 'a', 'peerA', 'x'.repeat(64), 'x'.repeat(65), '__proto__', [], [1, 'a'], [0, ''], [0, 'a'], {}, { at: [], val: [] }, true, uuid];
		const pick = () => pool[Math.floor(rnd() * pool.length)];
		const inRange = (/** @type {any} */ n) => Number.isInteger(n) && n >= 1 && n <= CEIL;
		const short = (/** @type {any} */ s) => typeof s === 'string' && s.length <= 64;
		let passed = 0;
		for (let i = 0; i < 4000; i++) {
			const g = { ...geo, rev: pick(), on: pick(), edges: pick() };
			const n = { type: 'meshnewer', uuid: pick(), rev: pick(), by: pick() };
			/** @type {any} */
			const key = pick();
			const o = { ...object, revs: rnd() < 0.3 ? pick() : { [typeof key === 'string' ? key : uuid]: pick(), [uuid + i]: pick() } };
			for (const m of [g, n, o]) expect(() => check(m)).not.toThrow();
			if (check(g)) {
				passed++;
				expect(g.rev === undefined || inRange(g.rev), 'rev ' + String(g.rev)).toBe(true);
				expect(g.on === undefined || short(g.on), 'on').toBe(true);
				expect(g.edges == null || (typeof g.edges === 'object' && !Array.isArray(g.edges)), 'edges').toBe(true);
			}
			if (check(n)) {
				passed++;
				expect(typeof n.uuid === 'string' && n.uuid.length > 0 && n.uuid.length <= 64 && inRange(n.rev) && short(n.by)).toBe(true);
			}
			if (check(o) && o.revs !== undefined) {
				passed++;
				for (const [k, v] of Object.entries(/** @type {any} */ (o.revs))) {
					expect(k.length > 0 && k.length <= 64 && k !== '__proto__', 'key ' + k).toBe(true);
					expect(Array.isArray(v) && v.length === 2 && short(v[1]) && (inRange(v[0]) || (v[0] === 0 && v[1] === '')), JSON.stringify(v)).toBe(true);
				}
			}
		}
		expect(passed, 'the fuzz reaches the accepting side too').toBeGreaterThan(50);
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

describe('the type of a message is a string', () => {
	it('a type that only reads like a known one is refused', () => {
		const uuid = '11111111-1111-4111-8111-111111111111';
		expect(validateWireMessage({ type: 'delete', uuid })).toBe(true);
		for (const type of [['delete'], { toString: () => 'delete' }, ['batch'], 7, null, undefined])
			expect(validateWireMessage({ type, uuid, items: [] }), JSON.stringify(type)).toBe(false);
	});
});
