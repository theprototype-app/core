// @ts-nocheck — assertions on plain objects
// ai-marks: a review note's drawing among the objects (noteMarks.js, a leaf). The tool's check refuses a wrong list
// whole; the boundary normaliser (a save, a peer's message) drops a wrong mark and caps the count.
import { describe, it, expect } from 'vitest';
import { checkNoteMarks, normalizeNoteMarks, mapMarkPoints, NOTE_MARKS_MAX, PATH_POINTS_MAX, MARK_SPAN_MAX } from '../../src/lib/noteMarks.js';
import { NOTE_RANGE_M } from '../../src/lib/noteReplies.js';

const arrow = { kind: 'arrow', points: [[0, 1, 0], [2, 1, 0]] };
const ring = { kind: 'ring', points: [[1, 0, 1]], r: 0.75 };
const path = { kind: 'path', points: [[0, 0, 0], [1, 0, 0], [1, 0, 1]], head: true };

describe('checkNoteMarks (the tool)', () => {
	it('takes the three kinds and keeps their fields', () => {
		const r = checkNoteMarks([arrow, ring, path]);
		expect(r.marks).toEqual([arrow, ring, path]);
	});
	it('an empty list takes the drawing away', () => {
		expect(checkNoteMarks([])).toEqual({ marks: [] });
	});
	it('one wrong mark refuses the whole list, naming every reason', () => {
		const r = checkNoteMarks([arrow, { kind: 'arrow', points: [[0, 0, 0]] }, { kind: 'blob', points: [] }]);
		expect(r.error).toMatch(/^nothing was drawn: marks\[1\]/);
		expect(r.problems.length).toBe(2);
	});
	it('the counts, the radius, the span, the range and stray fields are bounded', () => {
		const bad = [
			{ kind: 'ring', points: [[0, 0, 0]] },
			{ kind: 'ring', points: [[0, 0, 0]], r: 500 },
			{ kind: 'arrow', points: [[0, 0, 0], [0, 0, 0]] },
			{ kind: 'arrow', points: [[0, 0, 0], [MARK_SPAN_MAX + 1, 0, 0]] },
			{ kind: 'arrow', points: [[NOTE_RANGE_M * 2, 0, 0], [NOTE_RANGE_M * 2 + 1, 0, 0]] },
			{ kind: 'arrow', points: [[0, 0, 0], [1, NaN, 0]] },
			{ kind: 'path', points: Array.from({ length: PATH_POINTS_MAX + 1 }, (_, i) => [i * 0.1, 0, 0]) },
			{ kind: 'arrow', points: [[0, 0, 0], [1, 0, 0]], head: true },
			{ kind: 'arrow', points: [[0, 0, 0], [1, 0, 0]], r: 1 },
			{ kind: 'arrow', points: [[0, 0, 0], [1, 0, 0]], text: '<b>hi</b>' }
		];
		for (const m of bad) expect(checkNoteMarks([m]).error, JSON.stringify(m).slice(0, 80)).toMatch(/nothing was drawn/);
		expect(checkNoteMarks(Array(NOTE_MARKS_MAX + 1).fill(arrow)).error).toMatch(/at most 8/);
		expect(checkNoteMarks('arrow').error).toMatch(/a list/);
	});
});

describe('normalizeNoteMarks (a save, a peer)', () => {
	it('keeps the valid marks, drops the wrong ones, caps the count', () => {
		expect(normalizeNoteMarks([arrow, { kind: 'ring', points: [[0, 0, 0]], r: -1 }, ring])).toEqual([arrow, ring]);
		expect(normalizeNoteMarks(Array(20).fill(path)).length).toBe(NOTE_MARKS_MAX);
		expect(normalizeNoteMarks(undefined)).toEqual([]);
		expect(normalizeNoteMarks({ kind: 'arrow' })).toEqual([]);
	});
	it('rounds coordinates (a save stays small)', () => {
		const [m] = normalizeNoteMarks([{ kind: 'arrow', points: [[0.123456789, 0, 0], [1, 0, 0]] }]);
		expect(m.points[0][0]).toBe(0.1235);
	});
});

describe('mapMarkPoints', () => {
	it('maps every point and keeps the rest', () => {
		expect(mapMarkPoints([ring], (p) => [p[0] + 1, p[1], p[2]])).toEqual([{ ...ring, points: [[2, 0, 1]] }]);
	});
});
