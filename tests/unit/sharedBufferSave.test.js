// @ts-nocheck
// 116 (audit follow-up): text a peer typed into a shared code buffer is not marked made here by this
// person's Save; a Save of text only this person changed still is.
import { describe, expect, test, beforeEach } from 'vitest';
import { isMadeHere, madeHereDebug } from '../../src/lib/sandbox/madeHere.js';

beforeEach(() => madeHereDebug.reset());

async function openNode(code) {
	const ws = await import('../../src/lib/codeWorkspace.js');
	const { createFlowNode } = await import('../../src/lib/nodesHandler.js');
	const nodeId = 'n-' + Math.random().toString(36).slice(2);
	createFlowNode({ id: nodeId, type: 'script', position: { x: 0, y: 0 }, data: { label: 'Script', type: 'script', code } });
	const id = await ws.openCode({ source: 'script', ref: { nodeId } });
	expect(typeof id).toBe('string');
	return { ws, id };
}

describe('a save in a shared buffer', () => {
	test('this person\'s own change is marked', async () => {
		const { ws, id } = await openNode('var a = 1;');
		ws.setTabCode(id, 'var a = 2;');
		expect(await ws.saveCodeTab(id)).toMatchObject({ ok: true });
		expect(isMadeHere('var a = 2;')).toBe(true);
	});
	test('after a peer typed, the Save is not marked; the next own edit and Save is', async () => {
		const { ws, id } = await openNode('var b = 1;');
		ws.setTabCode(id, 'var b = 1; var peer = 1;', { remote: true });
		ws.setTabCode(id, 'var b = 1; var peer = 1; ');
		// the quiet apply-live save does not mark and does not clear the note
		expect(await ws.saveCodeTab(id, { quiet: true })).toMatchObject({ ok: true });
		expect(isMadeHere('var b = 1; var peer = 1; ')).toBe(false);
		ws.setTabCode(id, 'var b = 1; var peer = 1; var me;');
		expect(await ws.saveCodeTab(id, { quiet: true })).toMatchObject({ ok: true });
		expect(isMadeHere('var b = 1; var peer = 1; var me;')).toBe(false);
		// a pressed Save: still the shared text, not marked; it clears the note
		ws.setTabCode(id, 'var b = 1; var peer = 2;');
		expect(await ws.saveCodeTab(id)).toMatchObject({ ok: true });
		expect(isMadeHere('var b = 1; var peer = 2;')).toBe(false);
		// the person then edits and saves: theirs
		ws.setTabCode(id, 'var b = 1; var peer = 3;');
		expect(await ws.saveCodeTab(id)).toMatchObject({ ok: true });
		expect(isMadeHere('var b = 1; var peer = 3;')).toBe(true);
	});
	test('a remote echo of the same text notes nothing', async () => {
		const { ws, id } = await openNode('var c = 1;');
		ws.setTabCode(id, 'var c = 1;', { remote: true });
		ws.setTabCode(id, 'var c = 2;');
		expect(await ws.saveCodeTab(id)).toMatchObject({ ok: true });
		expect(isMadeHere('var c = 2;')).toBe(true);
	});
});
