// @ts-nocheck: fixture rows; the modules under test are typed
// "My files in a scene: Only ones I added or shared": the device's held list, what the host vouches for with it,
// the scene's own file by name, and the notice for a scene file written without some files.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import * as core from '../../src/lib/sessionProjectCore.js';
import * as vol from '../../src/lib/sessionVolumeCore.js';

const src = (/** @type {string} */ p) => readFileSync(new URL('../../src/lib/' + p, import.meta.url), 'utf8');

describe('held list: files a scene named while this device did not vouch for them', () => {
	it('cleans what storage holds', () => {
		expect(core.cleanHeldRefs(null)).toEqual({ hashes: [], full: false });
		expect(core.cleanHeldRefs({ hashes: ['a', 'a', 7, '', 'x'.repeat(129), 'b'], full: 1 })).toEqual({ hashes: ['a', 'b'], full: false });
		expect(core.cleanHeldRefs({ hashes: ['a'], full: true }).full).toBe(true);
		const many = Array.from({ length: core.HELD_REFS_MAX + 5 }, (_, i) => 'h' + i);
		const cut = core.cleanHeldRefs({ hashes: many });
		expect(cut.hashes.length).toBe(core.HELD_REFS_MAX);
		expect(cut.full).toBe(true);
	});
	it('adds without doubles; the same object when nothing changed', () => {
		const a = core.cleanHeldRefs({ hashes: ['a'] });
		expect(core.addHeldRefs(a, ['a'])).toBe(a);
		expect(core.addHeldRefs(a, ['b', 'b', 'a']).hashes).toEqual(['a', 'b']);
	});
	it('over the cap nothing is dropped to make room: the list says full', () => {
		const start = core.cleanHeldRefs({ hashes: Array.from({ length: core.HELD_REFS_MAX }, (_, i) => 'h' + i) });
		expect(start.full).toBe(false);
		const next = core.addHeldRefs(start, ['one-more']);
		expect(next.full).toBe(true);
		expect(next.hashes).toContain('h0');
		expect(next.hashes).not.toContain('one-more');
	});
	it('only a release takes a file off, and full stays', () => {
		const a = { hashes: ['a', 'b'], full: true };
		expect(core.dropHeldRefs(a, ['zzz'])).toBe(a);
		expect(core.dropHeldRefs(a, ['a'])).toEqual({ hashes: ['b'], full: true });
	});
	it('what goes on the list: named, not the scene file, not vouched, not allowed, ours and unshared', () => {
		const set = (...l) => new Set(l);
		const got = core.unvouchedNamed({ named: ['file', 'ok', 'said', 'theirs', 'mine', 'mine'], sceneFile: set('file'), vouched: set('ok'), allowed: set('said'), mine: (h) => h !== 'theirs' });
		expect(got).toEqual(['mine']);
	});
});

describe('vouchedHashes with the held list', () => {
	const scene = ['file', 'own', 'planted'];
	const sceneFile = ['file'];
	const held = { hashes: ['planted'], full: false };
	it('a new room with nobody linked: the whole scene, minus the held files', () => {
		expect([...core.vouchedHashes({ room: 'R2', linked: false, before: null, scene, sceneFile, held })].sort()).toEqual(['file', 'own']);
	});
	it('a "before the guests" list that holds a held file does not vouch for it', () => {
		const before = { room: 'R', hashes: ['own', 'planted'] };
		expect([...core.vouchedHashes({ room: 'R', linked: true, before, scene, sceneFile, held })].sort()).toEqual(['file', 'own']);
	});
	it('a full list vouches for the scene file alone', () => {
		const full = { hashes: [], full: true };
		expect([...core.vouchedHashes({ room: 'R2', linked: false, before: null, scene, sceneFile, held: full })]).toEqual(['file']);
	});
	it('without the strict setting nothing changes', () => {
		expect([...core.vouchedHashes({ room: 'R2', linked: false, before: null, scene, sceneFile })].sort()).toEqual(['file', 'own', 'planted']);
	});
});

describe('the scene file by name', () => {
	const files = [{ hash: 'named', name: 'Level 1.tpscene' }];
	it('a file opened from disk merely carries a name: a Library scene of that name is another scene', () => {
		expect([...core.sceneOwnFiles({ hash: '', name: 'Level 1', unsaved: true }, files, true)]).toEqual([]);
		expect([...core.sceneOwnFiles({ hash: 'ptr', name: 'Level 1', unsaved: true }, files, true)]).toEqual(['ptr']);
	});
	it('a Library scene and a name adopted from the session still go by name', () => {
		expect([...core.sceneOwnFiles({ hash: '', name: 'Level 1' }, files, true)]).toEqual(['named']);
		expect([...core.sceneOwnFiles({ hash: '', name: 'Level 1', unsaved: true, adopted: true }, files, true)]).toEqual(['named']);
	});
	it('the name the session gives is marked as adopted where it is set', () => {
		expect(src('levels.js')).toMatch(/currentLevel\.set\(\{ hash: '', name: scene, unsaved: true, adopted: true \}\)/);
	});
});

describe('a scene file written without some files', () => {
	it('names each file, at most three, in plain words', () => {
		expect(vol.sceneFileLeftOutText(['a.png'], false)).toBe('The scene file was written without "a.png" (not shared by you). Share it to include it.');
		expect(vol.sceneFileLeftOutText(['a', 'b'], true)).toBe('The scene file was written without 2 files (not in the project): "a", "b". Copy them into the project to include them.');
		expect(vol.sceneFileLeftOutText(['a', 'b', 'c', 'd', 'e'], false)).toContain('"a", "b", "c" and 2 more');
		expect(vol.sceneFileLeftOutText(['x"\n' + 'y'.repeat(100)], false)).not.toMatch(/\n|""|y{61}/);
		expect(vol.sceneFileLeftOutText(['a', 'b'], false)).not.toMatch(/\u2014/);
	});
	it('the writer asks the rule before a file rides, and the rule knows the held list', () => {
		const zip = src('sessionZip.js');
		expect(zip).toMatch(/carries && !carries\.may\(asset\.hash\)/);
		expect(zip).toMatch(/may: \(\) => false/); // the rule could not be read: nothing rides
		const v = src('sessionVolumes.js');
		expect(v).toMatch(/export async function sceneFileCarries\(\)/);
		expect(v).toMatch(/holdUnvouched\(\[hash\], \{ allowed: allowedRefs \}\)/);
		expect(v).toMatch(/releaseHeld\(\[h\]\)/);
	});
	it('the free-text read leaves out what people below Editor may write', () => {
		expect(src('sessionVolumes.js')).toMatch(/const \{ chats: _chats, game: _game, \.\.\.scene \} = m\.buildSessionPayload/);
	});
});
