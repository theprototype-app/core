// @ts-nocheck — assertions on plain objects
// review-mode (a): a note thread is Open or Resolved. The rules are a leaf (noteReplies.js): normalize, the filter
// the Notes drawer and the pins share, and the card's ‹ › walk inside the filter. Old saves (no field) load as Open.
import { describe, it, expect } from 'vitest';
import { normalizeResolved, isResolved, noteFilterOf, matchesNoteFilter, NOTE_FILTERS } from '../../src/lib/noteReplies.js';

const note = (id, resolved) => ({ id, text: id, ...(resolved !== undefined ? { resolved } : {}) });

describe('normalizeResolved', () => {
	it('an old save (no field) and junk are Open', () => {
		expect(normalizeResolved(undefined)).toBe(null);
		expect(normalizeResolved(true)).toBe(null);
		expect(normalizeResolved({ by: 5 })).toBe(null);
		expect(isResolved(note('a'))).toBe(false);
	});
	it('a resolve keeps who and when, capped', () => {
		expect(normalizeResolved({ by: 'Ana', ts: 10 })).toEqual({ by: 'Ana', ts: 10 });
		expect(normalizeResolved({ by: 'x'.repeat(200), ts: 10 }).by).toHaveLength(80);
		expect(isResolved(note('a', { by: 'Ana', ts: 10 }))).toBe(true);
	});
});

describe('the Open / Resolved / All filter', () => {
	const list = [note('a'), note('b', { by: 'Ana', ts: 1 }), note('c')];
	it('filters by status; All (and anything unknown) keeps every note', () => {
		expect(NOTE_FILTERS).toEqual(['all', 'open', 'resolved']);
		expect(list.filter(matchesNoteFilter('open')).map((n) => n.id)).toEqual(['a', 'c']);
		expect(list.filter(matchesNoteFilter('resolved')).map((n) => n.id)).toEqual(['b']);
		expect(list.filter(matchesNoteFilter('all'))).toHaveLength(3);
		expect(noteFilterOf('nonsense')).toBe('all');
		expect(noteFilterOf('open')).toBe('open');
	});
});
