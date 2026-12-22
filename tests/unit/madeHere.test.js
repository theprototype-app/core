// 116: the per-device made-here list. Code not on it is foreign, whatever came with it.
import { describe, it, expect, beforeEach } from 'vitest';
import { codeHash, isMadeHere, originOf, markMadeHere, markAppShipped, registerAppCode, madeHereDebug } from '../../src/lib/sandbox/madeHere.js';
import { safeStorage } from '../../src/lib/safeStorage';

beforeEach(() => madeHereDebug.reset());

describe('the hash', () => {
	it('is over the text, with line ends, a BOM and trailing space folded', () => {
		expect(codeHash('a = 1\nb = 2')).toMatch(/^c[0-9a-f]{32}$/);
		expect(codeHash('a = 1\r\nb = 2\r\n\n')).toBe(codeHash('a = 1\nb = 2'));
		expect(codeHash('\uFEFFa = 1\nb = 2')).toBe(codeHash('a = 1\nb = 2'));
		expect(codeHash('a = 1\nb = 3')).not.toBe(codeHash('a = 1\nb = 2'));
		expect(codeHash(' a = 1\nb = 2')).not.toBe(codeHash('a = 1\nb = 2'));
	});
	it('empty code has no hash and counts as made here (nothing runs)', () => {
		for (const c of ['', '  \n', null, undefined]) {
			expect(codeHash(c)).toBe('');
			expect(isMadeHere(c)).toBe(true);
			expect(originOf(c)).toBe('here');
		}
	});
});

describe('code not on the list is foreign', () => {
	it('unknown code is foreign, a local write makes it made here', () => {
		expect(isMadeHere('object.position.x = 1')).toBe(false);
		expect(markMadeHere('object.position.x = 1')).toBe(true);
		expect(isMadeHere('object.position.x = 1')).toBe(true);
		expect(originOf('object.position.x = 1')).toBe('here');
		expect(originOf('object.position.x = 2')).toBe('foreign');
	});
	it('nothing that travels with the code decides: only the text is read', () => {
		// the API takes text and nothing else; a tag, an author or a "mine" flag has no parameter to arrive in
		expect(markMadeHere.length).toBeLessThanOrEqual(2);
		expect(originOf.length).toBe(1);
		const tagged = { code: 'steal()', from: { handle: 'me', item: 'x' }, mine: true, madeHere: true };
		expect(originOf(tagged.code)).toBe('foreign');
	});
	it('foreign text saved unchanged stays foreign (met while running)', () => {
		const kit = 'kit code v1';
		expect(originOf(kit)).toBe('foreign');
		expect(markMadeHere(kit)).toBe(false);
		expect(isMadeHere(kit)).toBe(false);
		// the person edits it: a new text, made here
		expect(markMadeHere(kit + '\n// mine now', { prev: kit })).toBe(true);
		expect(isMadeHere(kit + '\n// mine now')).toBe(true);
		expect(isMadeHere(kit)).toBe(false);
	});
	it('foreign text saved unchanged stays foreign (never run, the save names what it replaces)', () => {
		const kit = 'kit code v2';
		expect(markMadeHere(kit, { prev: kit })).toBe(false);
		expect(markMadeHere(kit + '\r\n', { prev: kit })).toBe(false); // a line-end change is not an edit
		expect(isMadeHere(kit)).toBe(false);
	});
	it('saving the person\'s own text again keeps it', () => {
		expect(markMadeHere('mine')).toBe(true);
		expect(markMadeHere('mine', { prev: 'mine' })).toBe(true);
		expect(isMadeHere('mine')).toBe(true);
	});
});

describe('the stored list', () => {
	it('survives a new page and holds hashes only', () => {
		markMadeHere('one');
		markMadeHere('two');
		const stored = JSON.parse(safeStorage.getItem(madeHereDebug.KEY) ?? '[]');
		expect(stored).toEqual([codeHash('one'), codeHash('two')]);
		expect(JSON.stringify(stored)).not.toContain('one');
		madeHereDebug.reload();
		expect(isMadeHere('one')).toBe(true);
		expect(isMadeHere('three')).toBe(false);
	});
	it('ignores anything in storage that is not a hash', () => {
		safeStorage.setItem(madeHereDebug.KEY, JSON.stringify(['*', 'c' + 'g'.repeat(32), 5, null, { h: 1 }, codeHash('ok'), '__proto__']));
		madeHereDebug.reload();
		expect(madeHereDebug.list()).toEqual([codeHash('ok')]);
		safeStorage.setItem(madeHereDebug.KEY, '{"length": 3}');
		madeHereDebug.reload();
		expect(madeHereDebug.list()).toEqual([]);
		safeStorage.setItem(madeHereDebug.KEY, 'not json');
		madeHereDebug.reload();
		expect(madeHereDebug.list()).toEqual([]);
	});
	it('keeps the newest when it is full', () => {
		const seed = Array.from({ length: madeHereDebug.CAP }, (_, i) => 'c' + i.toString(16).padStart(32, '0'));
		safeStorage.setItem(madeHereDebug.KEY, JSON.stringify(seed));
		madeHereDebug.reload();
		markMadeHere('newest');
		const list = madeHereDebug.list();
		expect(list.length).toBe(madeHereDebug.CAP);
		expect(list.at(-1)).toBe(codeHash('newest'));
		expect(list).not.toContain(seed[0]);
		expect(list).toContain(seed[1]);
	});
});

describe('the app\'s own code', () => {
	it('a starter text the app registers counts as made here, and is not stored', () => {
		expect(isMadeHere('// app starter A')).toBe(false);
		registerAppCode('// app starter A');
		expect(isMadeHere('// app starter A')).toBe(true);
		expect(originOf('// app starter A')).toBe('here');
		expect(madeHereDebug.list()).not.toContain(codeHash('// app starter A'));
	});
	it('a scene from the app index: every code text inside is marked, even one met as foreign before', () => {
		const payload = {
			graphs: { scene: { nodes: [{ data: { type: 'script', code: 'tpl.a = 1' } }, { data: { type: 'behaviour', code: 'tpl.b = 2' } }] } },
			huds: { x: { screens: [{ elements: [{ kind: 'custom', code: 'tpl.c = 3' }] }] } },
			nodeLibrary: { 'by-x': { code: 'tpl.d = 4', hash: 'sha256-x' } },
			other: { code: 42 }
		};
		expect(originOf('tpl.a = 1')).toBe('foreign');
		expect(markMadeHere('tpl.a = 1')).toBe(false);
		expect(markAppShipped(payload)).toBe(4);
		for (const c of ['tpl.a = 1', 'tpl.b = 2', 'tpl.c = 3', 'tpl.d = 4']) expect(originOf(c)).toBe('here');
		madeHereDebug.reload();
		expect(isMadeHere('tpl.d = 4')).toBe(true);
		expect(markAppShipped(payload)).toBe(0);
	});
	it('the walk is capped: a deep or odd payload does not throw', () => {
		/** @type {any} */
		let deep = { code: 'too deep' };
		for (let i = 0; i < 40; i++) deep = { x: deep };
		expect(markAppShipped(deep)).toBe(0);
		expect(markAppShipped(null)).toBe(0);
		expect(markAppShipped('code')).toBe(0);
	});
});

describe('a kit\'s text and the AI\'s writes (audit follow-up)', () => {
	it('a text listed BEFORE the kit was added is the kit\'s after the Add', async () => {
		const { noteKitCode, foreignKeyOf } = await import('../../src/lib/sandbox/madeHere.js');
		const S = 'api.log("kit script")';
		expect(markMadeHere(S)).toBe(true);
		expect(originOf(S)).toBe('here');
		expect(noteKitCode([S], 'kit-1', 'Door system')).toBe(1);
		expect(isMadeHere(S)).toBe(false);
		expect(originOf(S)).toBe('foreign');
		expect(foreignKeyOf(S).key).toBe('kit:kit-1');
		// saving it again, by hand or by an AI, does not move it back
		expect(markMadeHere(S)).toBe(false);
		expect(markMadeHere(S, { ai: true })).toBe(false);
		expect(originOf(S)).toBe('foreign');
		// as a new page reads the stored records
		madeHereDebug.reload();
		expect(originOf(S)).toBe('foreign');
	});
	it('the app\'s own starter text stays made here even when a kit holds it', async () => {
		const { noteKitCode } = await import('../../src/lib/sandbox/madeHere.js');
		registerAppCode('// starter kit-proof');
		noteKitCode(['// starter kit-proof'], 'kit-2', 'K');
		expect(originOf('// starter kit-proof')).toBe('here');
	});
	it('an AI write is marked on a page that met nobody else\'s code', () => {
		expect(markMadeHere('ai.one()', { ai: true })).toBe(true);
		expect(originOf('ai.one()')).toBe('here');
	});
	it('an AI write is not marked once the page met foreign code; a person\'s save still is', () => {
		expect(originOf('peer.code()')).toBe('foreign');
		expect(markMadeHere('peer.code() // changed', { ai: true })).toBe(false);
		expect(markMadeHere('peer.code() // changed', { prev: 'peer.code()', ai: true })).toBe(false);
		expect(originOf('peer.code() // changed')).toBe('foreign');
		expect(markMadeHere('peer.code() // by hand', { prev: 'peer.code()' })).toBe(true);
	});
	it('an AI write is not marked after the AI was handed library text', async () => {
		const { noteOthersText } = await import('../../src/lib/sandbox/madeHere.js');
		noteOthersText();
		expect(markMadeHere('from.readme()', { ai: true })).toBe(false);
		expect(isMadeHere('from.readme()')).toBe(false);
		madeHereDebug.reload();
		expect(markMadeHere('from.readme()', { ai: true })).toBe(true);
	});
	it('code that arrived and never compiled is remembered as foreign', async () => {
		const { noteArrivedCode } = await import('../../src/lib/sandbox/madeHere.js');
		markMadeHere('mine()');
		noteArrivedCode(['mine()', 'switched.off()', 7, '']);
		expect(madeHereDebug.seenForeign()).toEqual([codeHash('switched.off()')]);
		expect(markMadeHere('switched.off()')).toBe(false);
		expect(markMadeHere('anything.new()', { ai: true })).toBe(false);
	});
});
