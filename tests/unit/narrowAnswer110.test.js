// Roadmap 110 (110-data-eyes): the narrow answer and the `changed` block every 110 tool shares.
import { describe, it, expect } from 'vitest';
import { narrowAnswer, narrowLimit, changedFrom, changedObject, changedBlock, mergeChanged, sizeOf, unionBounds, NARROW_ITEMS, NARROW_ITEMS_MAX, CHANGED_OBJECTS_MAX, CHANGED_WHAT } from '../../src/lib/agent/narrowAnswer.js';

const rows = (/** @type {number} */ n) => Array.from({ length: n }, (_, i) => i);

/** a unit box sitting on the ground @param {string} uuid @param {Partial<import('../../src/lib/agent/narrowAnswer.js').ObjectSnap>} [over] */
const snap = (uuid, over = {}) => ({
	uuid,
	name: 'Box',
	parent: null,
	position: [0, 0.5, 0],
	quaternion: [0, 0, 0, 1],
	scale: [1, 1, 1],
	bounds: { min: [-0.5, 0, -0.5], max: [0.5, 1, 0.5] },
	counts: { triangles: 12, vertices: 24 },
	shape: 1,
	color: '#ffffff',
	visible: true,
	...over
});

describe('narrowAnswer', () => {
	it('answers 20 items by default, with the rest counted and a cursor', () => {
		const a = narrowAnswer(rows(128), { summary: '128 faces' });
		expect([a.count, a.items.length, a.more, a.next]).toEqual([128, NARROW_ITEMS, 108, 20]);
		expect(a.summary).toBe('128 faces');
	});

	it('pages with next, caps limit at 100 and ends with no cursor', () => {
		const a = narrowAnswer(rows(128), { summary: '', next: 20, limit: 500 });
		expect([a.items[0], a.items.length, a.more, a.next]).toEqual([20, NARROW_ITEMS_MAX, 8, 120]);
		const last = narrowAnswer(rows(128), { summary: '', from: 120, limit: 100 });
		expect([last.items.length, last.more, 'next' in last]).toEqual([8, 0, false]);
	});

	it('a bad limit or cursor falls back to the default page', () => {
		expect(narrowLimit('x')).toBe(20);
		expect(narrowLimit(0)).toBe(20);
		expect(narrowLimit(7.4)).toBe(7);
		const a = narrowAnswer(rows(5), { summary: '', from: -3, limit: NaN });
		expect([a.items.length, a.more]).toEqual([5, 0]);
		expect(narrowAnswer(rows(5), { summary: '', from: 99 }).items).toEqual([]);
	});

	it('maps rows with their index, and items: false answers the summary alone', () => {
		const a = narrowAnswer(['a', 'b', 'c'], { summary: { n: 3 }, from: 1, item: (row, i) => i + row });
		expect(a.items).toEqual(['1b', '2c']);
		const s = narrowAnswer(rows(900), { summary: { faces: 900 }, items: false });
		expect(s).toEqual({ count: 900, summary: { faces: 900 }, items: [], more: 900 });
	});
});

describe('changedObject', () => {
	it('nothing changed is no entry', () => {
		expect(changedObject(snap('a'), snap('a'))).toBe(null);
	});

	it('moved says from where to where', () => {
		const e = changedObject(snap('a'), snap('a', { position: [2, 0.5, 0], bounds: { min: [1.5, 0, -0.5], max: [2.5, 1, 0.5] } }));
		expect(e.what).toEqual(['moved']);
		expect(e.position).toEqual({ before: [0, 0.5, 0], after: [2, 0.5, 0] });
		expect(e.bounds).toEqual({ before: { min: [-0.5, 0, -0.5], max: [0.5, 1, 0.5] }, after: { min: [1.5, 0, -0.5], max: [2.5, 1, 0.5] } });
		expect('size' in e).toBe(false);
	});

	it('turned is one angle in degrees', () => {
		const q = [0, Math.sin(Math.PI / 4), 0, Math.cos(Math.PI / 4)];
		const e = changedObject(snap('a'), snap('a', { quaternion: q }));
		expect(e.what).toEqual(['turned']);
		expect(e.turnedDeg).toBe(90);
	});

	it('a taller box is reshaped, with size and counts before and after', () => {
		const e = changedObject(snap('a'), snap('a', { bounds: { min: [-0.5, 0, -0.5], max: [0.5, 1.1, 0.5] }, counts: { triangles: 28, vertices: 48 }, shape: 2 }));
		expect(e.what).toEqual(['reshaped']);
		expect(e.size).toEqual({ before: [1, 1, 1], after: [1, 1.1, 1] });
		expect(e.counts).toEqual({ before: { triangles: 12, vertices: 24 }, after: { triangles: 28, vertices: 48 } });
	});

	it('a moved vertex with the same counts and the same box is still reshaped', () => {
		expect(changedObject(snap('a'), snap('a', { shape: 7 })).what).toEqual(['reshaped']);
	});

	it('scale is resized; colour, name, parent and visibility each have a word', () => {
		const e = changedObject(snap('a'), snap('a', { scale: [2, 2, 2], color: '#ff0000', name: 'Crate', parent: 'p', visible: false }));
		expect(e.what).toEqual(['resized', 'recoloured', 'renamed', 'reparented', 'hidden']);
		expect(e.color).toEqual({ before: '#ffffff', after: '#ff0000' });
		expect(e.renamed).toEqual({ before: 'Box', after: 'Crate' });
		expect(e.parent).toEqual({ before: null, after: 'p' });
		for (const w of e.what) expect(CHANGED_WHAT).toContain(w);
	});

	it('added has only an after box, removed only a before box; a hint adds its word', () => {
		expect(changedObject(null, snap('a')).bounds).toEqual({ after: { min: [-0.5, 0, -0.5], max: [0.5, 1, 0.5] } });
		expect(changedObject(snap('a'), null).bounds).toEqual({ before: { min: [-0.5, 0, -0.5], max: [0.5, 1, 0.5] } });
		expect(changedObject(snap('a'), snap('a'), ['keyed']).what).toEqual(['keyed']);
	});
});

describe('changedFrom', () => {
	it('the scout example: a box 10 cm taller says so in words and in numbers', () => {
		const c = changedFrom([snap('a')], [snap('a', { bounds: { min: [-0.5, 0, -0.5], max: [0.5, 1.1, 0.5] }, counts: { faces: 14, triangles: 28, vertices: 16 }, shape: 2 })]);
		expect(c.say).toBe('Box: taller by 0.1 m, 16 triangles added');
		expect(c.objects).toHaveLength(1);
		expect(c.bounds).toEqual({ before: { min: [-0.5, 0, -0.5], max: [0.5, 1, 0.5] }, after: { min: [-0.5, 0, -0.5], max: [0.5, 1.1, 0.5] } });
		expect([c.added, c.removed, c.more]).toEqual([0, 0, 0]);
	});

	it('counts created and deleted objects, and one box goes around all of them', () => {
		const c = changedFrom([snap('gone', { name: 'Old' })], [snap('new', { name: 'Lamp', bounds: { min: [3, 0, 3], max: [4, 2, 4] } })]);
		expect([c.added, c.removed]).toEqual([1, 1]);
		expect(c.objects.map((/** @type {any} */ o) => o.what[0]).sort()).toEqual(['added', 'removed']);
		expect(c.bounds).toEqual({ before: { min: [-0.5, 0, -0.5], max: [0.5, 1, 0.5] }, after: { min: [3, 0, 3], max: [4, 2, 4] } });
		expect(c.say).toContain('Lamp: added, 1 x 2 x 1 m');
	});

	it('lists at most 10 objects, then more; many of a kind read as a count', () => {
		const after = Array.from({ length: 25 }, (_, i) => snap('n' + i));
		const c = changedFrom([], after);
		expect([c.objects.length, c.more, c.added]).toEqual([CHANGED_OBJECTS_MAX, 15, 25]);
		expect(c.say).toBe('25 objects added');
		expect(c.counts).toEqual({ before: {}, after: { triangles: 300, vertices: 600 } });
	});

	it('an untouched object is left out; nothing changed says so', () => {
		const c = changedFrom([snap('a'), snap('b')], [snap('a'), snap('b', { position: [0, 2, 0] })]);
		expect(c.objects.map((/** @type {any} */ o) => o.uuid)).toEqual(['b']);
		expect(c.say).toBe('Box: moved by [0, 1.5, 0] m');
		const none = changedFrom([snap('a')], [snap('a')]);
		expect(none).toEqual({ say: "no object's pose, shape, colour or name changed", objects: [], added: 0, removed: 0, more: 0 });
	});

	it('a uniform scale reads as a factor; hints reach an object a snapshot shows unchanged', () => {
		const c = changedFrom([snap('a')], [snap('a', { scale: [2, 2, 2], bounds: { min: [-1, 0, -1], max: [1, 2, 1] } })], { hints: { a: ['keyed'] } });
		expect(c.say).toBe('Box: larger x2, keyed');
		expect(c.objects[0].what).toEqual(['resized', 'keyed']);
	});
});

describe('changedBlock and mergeChanged', () => {
	const own = () =>
		changedBlock({
			objects: [{ uuid: 'a', name: 'Box' }],
			counts: { before: { faces: 6, vertices: 8, triangles: 12 }, after: { faces: 14, vertices: 16, triangles: 28 } },
			bounds: { before: { min: [-0.5, 0, -0.5], max: [0.5, 1, 0.5] }, after: { min: [-0.5, 0, -0.5], max: [0.5, 1, 0.5] } }
		});

	it('a tool block alone is a whole block (the shape 110-mesh-words reads)', () => {
		const c = own();
		expect(c.counts).toEqual({ before: { faces: 6, vertices: 8, triangles: 12 }, after: { faces: 14, vertices: 16, triangles: 28 } });
		expect(c.bounds?.after).toEqual(c.bounds?.before);
		expect(c.bounds?.after).toEqual({ min: [-0.5, 0, -0.5], max: [0.5, 1, 0.5] });
		expect(c.objects[0]).toMatchObject({ uuid: 'a', name: 'Box', what: ['reshaped'] });
		expect(c.say).toBe('Box: 8 faces added');
		expect([c.added, c.removed, c.more]).toEqual([0, 0, 0]);
	});

	it('takes boxes as [[min], [max]] too, and drops a missing side', () => {
		const c = changedBlock({ objects: [{ uuid: 'a' }], bounds: { before: null, after: [[0, 0, 0], [1, 2, 3]] } });
		expect(c.bounds).toEqual({ after: { min: [0, 0, 0], max: [1, 2, 3] } });
		expect('counts' in c).toBe(false);
	});

	it('merged with the measured block, the tool counts (faces) and box win and the words join', () => {
		const measured = changedFrom([snap('a')], [snap('a', { counts: { triangles: 28, vertices: 48 }, shape: 2, color: '#00ff00' })]);
		const c = mergeChanged(own(), measured);
		expect(c.counts).toEqual({ before: { faces: 6, vertices: 8, triangles: 12 }, after: { faces: 14, vertices: 16, triangles: 28 } });
		expect(c.objects).toHaveLength(1);
		expect(c.objects[0].what).toEqual(['reshaped', 'recoloured']);
		expect(c.objects[0].counts.after.faces).toBe(14);
		expect(c.say).toBe('Box: 8 faces added, recoloured #ffffff to #00ff00');
	});

	it('either side alone passes through', () => {
		const measured = changedFrom([], [snap('n')]);
		expect(mergeChanged(null, measured)).toBe(measured);
		const o = own();
		expect(mergeChanged(o, null)).toBe(o);
		expect(mergeChanged(undefined, undefined)).toBe(null);
	});

	it('a tool record that is not an object list keeps its own fields beside the measured block (duplicate {array})', () => {
		const measured = changedFrom([snap('a')], [snap('a')]);
		const c = mergeChanged({ objects: 1, array: 'added', copiesDrawn: 5 }, measured);
		expect(c.copiesDrawn).toBe(5);
		expect(c.array).toBe('added');
		expect(c.objects).toEqual(measured.objects);
		expect(c.say).toBe(measured.say);
		const o = { objects: 1, array: 'added', copiesDrawn: 5 };
		expect(mergeChanged(o, null)).toBe(o);
	});
});

describe('boxes', () => {
	it('sizeOf is width, height, depth; unionBounds skips what has no box', () => {
		expect(sizeOf({ min: [0, 0, 0], max: [1, 2.5, 3] })).toEqual([1, 2.5, 3]);
		expect(sizeOf(null)).toBe(null);
		expect(unionBounds([null, { min: [0, 0, 0], max: [1, 1, 1] }, [[-2, 0, 0], [0, 3, 1]]])).toEqual({ min: [-2, 0, 0], max: [1, 3, 1] });
		expect(unionBounds([])).toBe(null);
	});
});

describe('fw-mcp-enhance C: rows that failed the same way say it once', () => {
	it('keeps the first text, points the others at it, and leaves the order', async () => {
		const { foldSameErrors } = await import('../../src/lib/agent/narrowAnswer.js');
		const why = 'unknown primitive "Bx" — one of Box, Sphere, Cylinder, Cone, Torus, Plane';
		const rows = [{ error: why }, { uuid: 'a', name: 'Ok' }, { error: why }, { uuid: 'b', error: why }, { error: 'another reason, long enough to fold' }];
		const out = foldSameErrors(rows);
		expect(out).toEqual([{ error: why }, { uuid: 'a', name: 'Ok' }, { error: 'same as item 0' }, { uuid: 'b', error: 'same as item 0' }, { error: 'another reason, long enough to fold' }]);
		expect(out.filter((r) => r.error).length).toBe(4);
		expect(JSON.stringify(out).length).toBeLessThan(JSON.stringify(rows).length - 100);
		expect(rows[2].error).toBe(why);
	});
	it('returns the same rows when nothing repeats, and leaves short texts alone', async () => {
		const { foldSameErrors } = await import('../../src/lib/agent/narrowAnswer.js');
		const rows = [{ error: 'a first reason that is long enough' }, { ok: true }];
		expect(foldSameErrors(rows)).toBe(rows);
		const short = [{ error: 'no object' }, { error: 'no object' }];
		expect(foldSameErrors(short)).toBe(short);
		expect(foldSameErrors(/** @type {any} */ (null))).toBe(null);
	});
});
