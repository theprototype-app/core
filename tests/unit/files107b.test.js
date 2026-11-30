import { describe, it, expect } from 'vitest';
import { findQueryProblem, findHitRow, FIND_MATCH, FIND_MAX_QUERY, READ_ACTIONS, WRITE_ACTIONS } from '../../src/lib/ai/filesCore.js';
import { findInSources } from '../../src/lib/codeFind.js';
import { personToolReads } from '../../src/lib/ai/personToolNames.js';
import { MORE_KIND, SHOW_KINDS } from '../../src/lib/ai/showCore.js';

// 107b F1 (roadmap 107 part 2, wave 3): files round 2 — find in files, save the Code tabs, the Preview by name,
// scene versions, a model replaced in place, prefab tags / folders / update.

describe('107b F1 find: the query guard', () => {
	it('refuses an empty or long query and a nested repeat in a regex', () => {
		expect(findQueryProblem('', false)).toMatch(/what to look for/);
		expect(findQueryProblem('x'.repeat(FIND_MAX_QUERY + 1), false)).toMatch(/at most/);
		expect(findQueryProblem('(a+)+', true)).toMatch(/repeats a repeat/);
		expect(findQueryProblem('(ab*)*c', true)).toMatch(/repeats a repeat/);
		expect(findQueryProblem('(x{2,})+', true)).toMatch(/repeats a repeat/);
	});
	it('lets ordinary text and ordinary patterns through (a literal "(a+)+" is just text)', () => {
		expect(findQueryProblem('(a+)+', false)).toBeNull();
		expect(findQueryProblem('score\\s*\\+=', true)).toBeNull();
		expect(findQueryProblem('(\\w+)\\s*=', true)).toBeNull();
		expect(findQueryProblem('onHit', false)).toBeNull();
		expect(FIND_MATCH).toEqual(['case', 'word', 'regex', 'modules']);
	});
});

describe('107b F1 find: hits say where they are', () => {
	const sources = [
		{ key: 'tab:t1', title: 'door.js', code: 'let score = 0;\nscore += 1;', request: { tabId: 't1' } },
		{ key: 'n:scene:n7', title: 'Counter', code: 'emit(score)', request: { source: 'script', ref: { nodeId: 'n7', graphId: 'scene' } } },
		{ key: 'n:u1:n9', title: 'Hero', code: 'export default { score: 1 }', request: { source: 'behaviour', ref: { nodeId: 'n9', graphId: 'u1' } } },
		{ key: 'f:i2', title: 'util.js', code: '// no match', request: { source: 'script', ref: { itemId: 'i2' } } },
		{ key: 'm:golf/rules.js', title: 'golf/rules.js', code: 'score()', request: { source: 'module', ref: { moduleId: 'golf', name: 'rules.js' } } }
	];
	it('finds across every kind with the workspace matcher, and shapes each source', () => {
		const out = findInSources(sources, 'score', { maxMatches: 100 });
		expect(out.total).toBe(5);
		const tab = { id: 't1', kind: 'file', itemId: 'i1', code: 'a', saved: 'b' };
		const rows = out.results.map((r) => {
			const src = sources.find((s) => s.key === r.key);
			return findHitRow(/** @type {any} */ (src), r.matches, { tab: src?.request?.tabId ? tab : null, pathOfItemId: (id) => (id === 'i1' ? 'Scripts/door.js' : null) });
		});
		expect(rows[0]).toEqual({ source: 'door.js', kind: 'file', path: 'Scripts/door.js', unsaved: true, lines: [{ line: 1, text: 'let score = 0;' }, { line: 2, text: 'score += 1;' }] });
		expect(rows[1]).toMatchObject({ kind: 'script node', node: 'n7', flow: 'scene' });
		expect(rows[2]).toMatchObject({ kind: 'behaviour node', node: 'n9', flow: 'u1' });
		expect(rows[3]).toMatchObject({ kind: 'module source (read-only)', source: 'golf/rules.js' });
	});
	it('word and case narrow it; the cap holds', () => {
		expect(findInSources(sources, 'Score', { caseSensitive: true }).total).toBe(0);
		expect(findInSources([{ key: 'k', title: 't', code: 'scores score' }], 'score', { wholeWord: true }).total).toBe(1);
		const many = [{ key: 'k', title: 't', code: 'x\n'.repeat(300) }];
		const capped = findInSources(many, 'x', { maxMatches: 100 });
		expect(capped.total).toBe(100);
		expect(capped.capped).toBe(true);
	});
});

describe('107b F1 reads, writes and kinds', () => {
	it('find is a read (a look-only connection and a viewer may call it); save is a write', () => {
		expect(personToolReads('files', { action: 'find' })).toBe(true);
		expect(personToolReads('files', { action: 'save' })).toBe(false);
		expect(READ_ACTIONS).toContain('find');
		expect(WRITE_ACTIONS).toEqual(expect.arrayContaining(['save', 'replace']));
	});
	it('preview rides the panel kind: no new first-use question', () => {
		expect(MORE_KIND.preview).toBe('panel');
		expect(SHOW_KINDS).toEqual(['panel', 'camera', 'code']);
	});
});

import { sceneVersionRows, resolveVersionId, CHECKPOINT_PREFIX } from '../../src/lib/ai/filesCore.js';

describe('107b F1 scene versions: the rows Version history shows', () => {
	const A = 'a'.repeat(64);
	const B = 'b'.repeat(64);
	const C = 'c'.repeat(64);
	it('newest first, one row per hash (a restore re-appends), current / previous / pinned / labels / held', () => {
		const entry = { history: [A, B, C, A], pinned: [B], labels: { B: 'x', [B]: 'client review' } };
		const rows = sceneVersionRows(entry, (h) => (h === C ? null : { createdAt: Date.UTC(2026, 10, 29, 12) }));
		expect(rows.map((r) => r.hash)).toEqual([A, C, B]);
		expect(rows[0]).toMatchObject({ id: A.slice(0, 12), current: true, previous: false, held: true, at: '2026-11-29T12:00:00.000Z' });
		expect(rows[1]).toMatchObject({ previous: true, held: false, at: null, label: null });
		expect(rows[2]).toMatchObject({ pinned: true, label: 'client review' });
		expect(sceneVersionRows(null, () => null)).toEqual([]);
	});
	it('an id is a checkpoint, or the start of one saved hash (8 characters at least, unique)', () => {
		const AB = 'ab' + 'x'.repeat(62);
		expect(resolveVersionId(CHECKPOINT_PREFIX + 'k9', [])).toEqual({ kind: 'checkpoint', id: 'k9' });
		expect(resolveVersionId(A.slice(0, 12), [A, B])).toEqual({ kind: 'saved', hash: A });
		expect(resolveVersionId('aaaa', [A])).toMatchObject({ error: expect.stringMatching(/8 characters/) });
		expect(resolveVersionId('dddddddd', [A])).toMatchObject({ error: expect.stringMatching(/no saved version/) });
		expect(resolveVersionId('', [A])).toMatchObject({ error: expect.any(String) });
		expect(resolveVersionId(CHECKPOINT_PREFIX, [A])).toMatchObject({ error: expect.any(String) });
		expect(resolveVersionId('aaaaaaaa', [A, A])).toEqual({ kind: 'saved', hash: A });
		expect(resolveVersionId('abxxxxxx', [AB, 'abxxxxxxy' + 'z'.repeat(55)])).toMatchObject({ error: expect.stringMatching(/matches 2/) });
	});
	it('versions is a read; label / pin / restore / rename / duplicate are not', () => {
		expect(personToolReads('scene', { action: 'versions' })).toBe(true);
		for (const a of ['label', 'pin', 'restore', 'rename', 'duplicate']) expect(personToolReads('scene', { action: a })).toBe(false);
	});
});

import { personToolEdits } from '../../src/lib/ai/personToolNames.js';
import { summarizeToolCall } from '../../src/lib/agentLogSummary.js';

describe('107b F1 replace is an agent step undo_last owns', () => {
	it('only files {replace} makes a scene undo step among the person tools', () => {
		expect(personToolEdits('files', { action: 'replace' })).toBe(true);
		for (const a of ['rename', 'move', 'save', 'find', 'write']) expect(personToolEdits('files', { action: a })).toBe(false);
		expect(personToolEdits('scene', { action: 'restore' })).toBe(false);
	});
	it('the action log says it in words', () => {
		expect(summarizeToolCall('files', { action: 'replace', object: 'u1' }, { replaced: 'Barrel', with: 'tank.glb', sameObject: true })).toBe('replaced the model of Barrel with tank.glb');
	});
});

import * as codeFind from '../../src/lib/codeFind.js';
import * as filesCore from '../../src/lib/ai/filesCore.js';

describe('107b F1 the find matcher is the Code tab\'s, word for word', () => {
	const src = [
		{ key: 'a', title: 'a.js', code: 'let score = 0;\r\nscore += 1; // Score\n' + 'x'.repeat(200) + ' score ' + 'y'.repeat(50) },
		{ key: 'b', title: 'b', code: 'scores\tscore\nnothing here\n(a+b)*c [x] $1 \\ end' },
		{ key: 'c', title: 'c', code: 'q\n'.repeat(40) }
	];
	const cases = [
		['score', {}],
		['Score', { caseSensitive: true }],
		['score', { wholeWord: true }],
		['sc(o)re\\s*\\+=', { regex: true }],
		['(a+b)*c [x] $1 \\', {}],
		['q', { maxMatches: 7 }],
		['x*', { regex: true }],
		['[', { regex: true }],
		['', {}]
	];
	it('every case answers the same as codeFind.findInSources (filesCore keeps a copy: the chunk-file ceiling)', () => {
		for (const [q, o] of cases) expect(filesCore.findInSources(src, /** @type {string} */ (q), /** @type {any} */ (o))).toEqual(codeFind.findInSources(src, /** @type {string} */ (q), /** @type {any} */ (o)));
	});
});
