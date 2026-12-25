// @ts-nocheck
// Notes after a dropped link: the newest words and the removals win on every page, whatever order they arrive in.
import { it, expect, vi, beforeEach } from 'vitest';
vi.hoisted(() => { const id = (v) => v; id.raw = id; id.by = (f) => f(); id.snapshot = id; globalThis.$state = id; globalThis.$derived = id; globalThis.$effect = () => {}; globalThis.$effect.root = () => () => {}; });
import { get } from 'svelte/store';
const { peers } = await import('../../src/stores/appStore');
const notes = await import('../../src/lib/annotationsHandler.js');
const note = (text, ts) => ({ id: 'n', objectUuid: 'o', text, ts, offset: [0, 0, 0] });
beforeEach(() => { notes.clearNotes?.() ?? notes.annotations.set([]); peers.set(null); });
/** one page: what it sent, as the others get it */
const page = (fn) => { const sent = []; peers.set({ send: (m) => sent.push(structuredClone(m)) }); fn(); peers.set(null); return sent; };
const reset = () => { notes.clearNotes?.(); notes.annotations.set([]); };
const text = () => get(notes.annotations).map((n) => n.text);

it('a note rewritten while the link was down keeps its new words', () => {
	notes.applyAnnotation({ op: 'set', annotation: note('old', 1000) });
	notes.setAnnotation(note('new words', 1000));
	notes.applyAnnotationsSnapshot([note('old', 1000)]);
	expect(text()).toEqual(['new words']);
});
it('a note removed while the link was down stays removed, and the peer that still has it is told', () => {
	const made = page(() => notes.setAnnotation(note('old', 1000)))[0].annotation;
	notes.deleteAnnotation('n');
	const back = [];
	notes.applyAnnotationsSnapshot([made], { open: true, send: (m) => back.push(m) });
	expect(text()).toEqual([]);
	reset(); notes.applyAnnotationsSnapshot([made]); // the peer that still has it
	for (const m of back) notes.applyAnnotation(m);
	expect(text()).toEqual([]);
});
it('two saves that cross end on the same words on both pages', () => {
	const a = page(() => notes.setAnnotation(note('from A', 1000)));
	reset();
	const b = page(() => notes.setAnnotation(note('from B', 1000)));
	const ends = [[a, b], [b, a]].map((both) => { reset(); for (const m of both.flat()) notes.applyAnnotation(m); return text(); });
	expect(ends[0]).toEqual(ends[1]);
	b[0].annotation.changedAt = a[0].annotation.changedAt; // the very same moment
	const same = [[a, b], [b, a]].map((both) => { reset(); for (const m of both.flat()) notes.applyAnnotation(m); return text(); });
	expect(same[0]).toEqual(same[1]);
});
it('a reply sent from an older copy does not bring the old words back, and both replies stay', () => {
	const first = page(() => notes.setAnnotation(note('old', 1000)))[0].annotation;
	const reply = page(() => notes.addReply('n', 'hello'));
	reset(); notes.applyAnnotationsSnapshot([first]);
	notes.setAnnotation({ ...get(notes.annotations)[0], text: 'new words' });
	notes.applyAnnotation(reply[0]);
	expect(text()).toEqual(['new words']);
	expect(notes.visibleReplies(get(notes.annotations)[0])).toHaveLength(1);
});
it('a removal undone puts the note back for everybody, and the next scene starts clean', () => {
	const made = page(() => notes.setAnnotation(note('old', 1000)))[0].annotation;
	const gone = page(() => notes.deleteAnnotation('n'));
	const undone = page(() => notes.setAnnotation(made));
	reset(); for (const m of [...gone, ...undone]) notes.applyAnnotation(m);
	expect(text()).toEqual(['old']);
	notes.deleteAnnotation('n'); notes.clearNotes();
	notes.applyAnnotationsSnapshot([made]);
	expect(text()).toEqual(['old']);
});
