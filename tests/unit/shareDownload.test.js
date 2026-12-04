import { describe, it, expect } from 'vitest';
import {
	ACTIVE,
	MAX_DOWNLOAD_NAME,
	cleanFileName,
	cleanLabel,
	extensionOf,
	isActiveName,
	fromPeer,
	sharerOf,
	sharerName,
	sharerStamp,
	keptAsText,
	downloadName,
	downloadAsks,
	downloadQuestion,
	downloadQuestionMany
} from '../../src/lib/shareDownload.js';
import { kindOf } from '../../src/lib/explorer.js';

// Explorer downloads: the list of file types that ask, the name written to disk, the ".txt" rule,
// and who a row came from.

const bob = { id: 'bob-peer-id', name: 'Bob' };
/** @param {string} name @param {Record<string, any>} [more] */
const mine = (name, more = {}) => ({ id: 'i1', name, kind: 'text', ...more });
/** @param {string} name @param {Record<string, any>} [more] */
const theirs = (name, more = {}) => ({ id: 'i2', name, kind: 'text', share: 'peer', owner: bob, sharedBy: bob, ...more });
const me = { id: 'my-peer-id', name: 'Me' };
const roster = [[bob.id, 'Bob'], [me.id, 'Me'], ['cy-peer-id', 'Cy']];

describe('the ACTIVE list', () => {
	it('is the one list, exactly as ruled', () => {
		expect([...ACTIVE].sort()).toEqual(
			'html htm xhtml svg js mjs hta exe msi bat cmd com scr ps1 vbs lnk url desktop app command sh jar apk dmg pkg'.split(' ').sort()
		);
		expect(Object.isFrozen(ACTIVE)).toBe(true);
		expect(new Set(ACTIVE).size).toBe(ACTIVE.length);
	});
	it('reads the extension whatever its case, and only the last one', () => {
		for (const ext of ACTIVE) expect(isActiveName('x.' + ext), ext).toBe(true);
		expect(isActiveName('X.HTML')).toBe(true);
		expect(isActiveName('photo.png.Exe')).toBe(true);
		expect(isActiveName('page.html.txt')).toBe(false);
		expect(isActiveName('.sh')).toBe(true);
		for (const name of ['a.png', 'a.txt', 'a.glb', 'a.tpscene', 'a.json', 'a.md', 'html', 'a', '']) expect(isActiveName(name), name).toBe(false);
	});
	it('judges the name as it would be written, not as it was sent', () => {
		expect(isActiveName('x.html. ')).toBe(true);
		expect(isActiveName('x.html...')).toBe(true);
		expect(isActiveName('x.ht\u200bml')).toBe(true);
		expect(isActiveName('x.exe\u202e')).toBe(true);
		expect(isActiveName('x.exe\u0000')).toBe(true);
		expect(isActiveName('x.exe\u00a0')).toBe(true);
	});
});

describe('the name written to disk', () => {
	it('has no path separators', () => {
		expect(cleanFileName('../../etc/passwd')).toBe('.._.._etc_passwd');
		expect(cleanFileName('a\\b\\c.png')).toBe('a_b_c.png');
		expect(cleanFileName('C:\\x.png')).toBe('C__x.png');
		expect(cleanFileName('x.txt:stream')).toBe('x.txt_stream');
		expect(cleanFileName('/abs.png')).toBe('_abs.png');
	});
	it('has no control or direction characters', () => {
		expect(cleanFileName('a\u0000b\u001fc\u007fd\u009fe.png')).toBe('abcde.png');
		expect(cleanFileName('line\nbreak\r\t.png')).toBe('linebreak.png');
		// the classic: reads "codexe.png" on screen, is an .exe on disk
		expect(cleanFileName('cod\u202egnp.exe')).toBe('codgnp.exe');
		expect(cleanFileName('a\u202a\u202b\u202c\u202d\u2066\u2067\u2068\u2069\u200e\u200f\u061cb.png')).toBe('ab.png');
		expect(cleanFileName('a\u2028b\u2029c\ufeff\u2060.png')).toBe('abc.png');
	});
	it('has no trailing dots or spaces', () => {
		expect(cleanFileName('x.png.')).toBe('x.png');
		expect(cleanFileName('x.png . . ')).toBe('x.png');
		expect(cleanFileName('  x.png  ')).toBe('x.png');
		expect(cleanFileName('x.png\u00a0')).toBe('x.png');
		expect(cleanFileName('.hidden')).toBe('.hidden');
	});
	it('is 120 characters at most and keeps its extension', () => {
		const long = 'a'.repeat(300) + '.html';
		const out = cleanFileName(long);
		expect(Array.from(out).length).toBe(MAX_DOWNLOAD_NAME);
		expect(out.endsWith('.html')).toBe(true);
		expect(MAX_DOWNLOAD_NAME).toBe(120);
		// cutting may not mint an extension out of the stem
		const dotted = 'a'.repeat(116) + '.exe' + 'b'.repeat(40) + '.png';
		expect(extensionOf(cleanFileName(dotted))).toBe('png');
		expect(Array.from(cleanFileName(dotted)).length).toBeLessThanOrEqual(120);
		// no extension, or one too long to be one: a plain cut
		expect(Array.from(cleanFileName('b'.repeat(200))).length).toBe(120);
		expect(Array.from(cleanFileName('c'.repeat(100) + '.' + 'd'.repeat(100))).length).toBe(120);
		// counted in characters, never half of one
		const wide = '\u{1f600}'.repeat(200) + '.png';
		expect(Array.from(cleanFileName(wide)).length).toBe(120);
		expect(cleanFileName(wide).endsWith('.png')).toBe(true);
		// a cut that lands on a dot or a space does not leave one behind
		expect(cleanFileName('e'.repeat(119) + '.' + 'f'.repeat(30))).toBe('e'.repeat(119));
		expect(cleanFileName('e'.repeat(119) + ' ' + 'f'.repeat(30))).toBe('e'.repeat(119));
	});
	it('is never empty', () => {
		for (const name of ['', '   ', '...', '\u202e', null, undefined]) expect(cleanFileName(name)).toBe('download');
		expect(cleanFileName('/')).toBe('_');
	});
	it('leaves an ordinary name alone', () => {
		for (const name of ['door.js', 'My scene (2).tpscene', 'été 2026.png', '日本語.glb', 'a.b.c.txt']) expect(cleanFileName(name)).toBe(name);
	});
});

describe('who a row came from', () => {
	it('our own files are nobody else\'s', () => {
		for (const item of [mine('a.html'), mine('a.html', { share: 'mine', owner: { id: 'me', name: 'Me' } }), mine('a.html', { share: 'no' }), mine('a.html', { wasShared: true }), null, undefined]) {
			expect(fromPeer(item)).toBe(false);
			expect(sharerOf(item)).toBe(null);
			expect(sharerName(item)).toBe('');
		}
	});
	it('a copy unshared and then re-shared by its holder keeps the stamp and the question', () => {
		const received = theirs('x.html');
		const unshared = { ...received, share: 'no', owner: undefined, wasShared: true };
		const reshared = { ...unshared, share: 'mine', owner: me, wasShared: undefined };
		for (const item of [received, unshared, reshared]) {
			expect(item.sharedBy).toEqual(bob);
			expect(sharerName(item, roster, me.id)).toBe('Bob');
			expect(downloadAsks(item, null)).toBe(true);
			expect(downloadQuestion(item, roster, me.id)).toMatch(/^Bob shared this file\./);
		}
	});
	it('the name is who the bytes came from, never the owner a row claims', () => {
		expect(fromPeer(theirs('a.png'))).toBe(true);
		expect(sharerName(theirs('a.png'))).toBe('Bob');
		// a row claiming another owner (the reader's own name included) shows the sender
		expect(sharerName(theirs('a.png', { owner: { id: 'x', name: 'Ann', account: 'ann' } }), roster, me.id)).toBe('Bob');
		expect(sharerName(theirs('a.png', { owner: me }), roster, me.id)).toBe('Bob');
		expect(sharerOf(theirs('a.png', { owner: me }))).toEqual(bob);
		// a third participant serving the bytes is named, and that is true
		expect(sharerName(theirs('a.png', { sharedBy: { id: 'cy-peer-id', name: '' } }), roster, me.id)).toBe('Cy');
		// a row with no bytes here yet names nobody (its owner is only a claim), and still counts as theirs
		expect(fromPeer({ remoteItem: true, owner: bob })).toBe(true);
		expect(sharerName({ remoteItem: true, owner: bob }, roster, me.id)).toBe('');
		expect(sharerName(theirs('a.png', { sharedBy: undefined }))).toBe('');
	});
	it('the roster name wins over the stamp, and a peer that left keeps the stamp or its id', () => {
		expect(sharerName(theirs('a.png', { sharedBy: { id: bob.id, name: 'Old name' } }), [[bob.id, 'Robert']])).toBe('Robert');
		expect(sharerName(theirs('a.png', { sharedBy: { id: bob.id, name: 'Old name' } }), [])).toBe('Old name');
		expect(sharerName(theirs('a.png', { sharedBy: { id: 'abcdef', name: '' } }), [])).toBe('peer abcd');
	});
	it('never the reader\'s own name on a file that is not theirs', () => {
		expect(sharerName(theirs('a.png', { sharedBy: me }), roster, me.id)).toBe('');
		expect(downloadQuestion(theirs('x.html', { sharedBy: me }), roster, me.id)).toMatch(/^Another participant shared this file\./);
	});
	it('the stamp outlives an unshare and a re-share', () => {
		const unshared = mine('a.html', { share: 'no', wasShared: true, sharedBy: bob });
		expect(fromPeer(unshared)).toBe(true);
		expect(sharerName(unshared)).toBe('Bob');
		const reshared = mine('a.html', { share: 'mine', owner: me, sharedBy: bob });
		expect(sharerName(reshared, roster, me.id)).toBe('Bob');
		expect(sharerName(theirs('a.html', { owner: { id: 'c', name: 'Cy' } }), roster)).toBe('Bob');
	});
	it('a name from the wire is drawn as one plain line', () => {
		expect(cleanLabel('Bob\u202e\n\tthe  builder')).toBe('Bob the builder');
		expect(Array.from(cleanLabel('x'.repeat(200))).length).toBe(40);
		expect(sharerName(theirs('a.png', { sharedBy: { id: 'x', name: 'Eve\u202egnp' } }))).toBe('Evegnp');
		expect(sharerName(theirs('a.png', { sharedBy: { id: 'x', name: 'Eve' } }), [['x', 'Ev\u202ee']])).toBe('Eve');
	});
	it('the stamp is the sender and its roster name, nothing else', () => {
		expect(sharerStamp('p2', 'Ann')).toEqual({ id: 'p2', name: 'Ann' });
		expect(sharerStamp('p2')).toEqual({ id: 'p2', name: '' });
		expect(sharerStamp('p3', 'x'.repeat(500))?.name.length).toBe(80);
		expect(sharerStamp('', 'Ann')).toBe(null);
		expect(sharerStamp(null)).toBe(null);
	});
});

describe('the .txt rule', () => {
	it('a row kept as text although its name says another kind downloads as .txt', () => {
		const row = theirs('drawing.png', { kind: 'text' });
		expect(keptAsText(row, kindOf(row.name))).toBe(true);
		expect(downloadName(row, kindOf(row.name))).toBe('drawing.png.txt');
		expect(downloadAsks(row, kindOf(row.name))).toBe(false);
	});
	it('an ACTIVE name kept as text is written as .txt and so does not ask', () => {
		const row = theirs('drawing.svg', { kind: 'text' });
		expect(downloadName(row, 'svg')).toBe('drawing.svg.txt');
		expect(downloadAsks(row, 'svg')).toBe(false);
		// the same row accepted as its kind keeps its name, and asks
		const kept = theirs('drawing.svg', { kind: 'svg' });
		expect(downloadName(kept, 'svg')).toBe('drawing.svg');
		expect(downloadAsks(kept, 'svg')).toBe(true);
	});
	it('does not touch text that is text, a kind that matches, or our own files', () => {
		for (const name of ['notes.txt', 'data.json', 'door.js', 'readme.md']) {
			expect(keptAsText(theirs(name), kindOf(name)), name).toBe(false);
			expect(downloadName(theirs(name), kindOf(name))).toBe(name);
		}
		expect(keptAsText(theirs('a.png', { kind: 'image' }), 'image')).toBe(false);
		// a name no kind claims (x.html) is plain text here: it keeps its name, and asks
		expect(kindOf('x.html')).toBe(null);
		expect(keptAsText(theirs('x.html'), kindOf('x.html'))).toBe(false);
		expect(downloadName(theirs('x.html'), kindOf('x.html'))).toBe('x.html');
		expect(keptAsText(mine('drawing.png'), 'image')).toBe(false);
		expect(downloadName(mine('drawing.png'), 'image')).toBe('drawing.png');
	});
	it('the .txt name still fits in 120 characters', () => {
		const row = theirs('p'.repeat(300) + '.png', { kind: 'text' });
		const out = downloadName(row, 'image');
		expect(Array.from(out).length).toBe(120);
		expect(out.endsWith('.png.txt')).toBe(true);
	});
});

describe('when a download asks', () => {
	it('a file from somebody else with an ACTIVE name asks', () => {
		// a peer's record of the kind its name claims (81 X2 made .svg a kind of its own, `svg`; the rest are text)
		for (const ext of ACTIVE) expect(downloadAsks(theirs('x.' + ext, { kind: kindOf('x.' + ext) ?? 'text' }), kindOf('x.' + ext)), ext).toBe(true);
		// 191-int: a peer's TEXT record named .svg (not the sanitiser's bytes) is written as .svg.txt, so it runs nothing and does not ask
		expect(downloadName(theirs('x.svg'), kindOf('x.svg'))).toBe('x.svg.txt');
		expect(downloadAsks(theirs('x.svg'), kindOf('x.svg'))).toBe(false);
		expect(downloadAsks(mine('x.html', { sharedBy: bob }), null)).toBe(true);
		expect(downloadAsks({ remoteItem: true, name: 'x.exe', owner: bob }, null)).toBe(true);
	});
	it('our own files never ask, whatever their name', () => {
		for (const ext of ACTIVE) {
			expect(downloadAsks(mine('x.' + ext), kindOf('x.' + ext)), ext).toBe(false);
			expect(downloadAsks(mine('x.' + ext, { share: 'mine', owner: { id: 'me', name: 'Me' } }), null), ext).toBe(false);
		}
	});
	it('somebody else\'s file with an ordinary name does not ask', () => {
		for (const name of ['a.png', 'a.glb', 'a.tpscene', 'a.txt', 'a.json', 'a.mp3']) expect(downloadAsks(theirs(name), kindOf(name)), name).toBe(false);
	});
	it('a name dressed up to hide its type still asks', () => {
		expect(downloadAsks(theirs('photo\u202egnp.exe'), null)).toBe(true);
		expect(downloadAsks(theirs('page.html. . '), null)).toBe(true);
		expect(downloadAsks(theirs('a'.repeat(400) + '.hta'), null)).toBe(true);
	});
	it('asks in the ruled words', () => {
		expect(downloadQuestion(theirs('x.html'))).toBe('Bob shared this file. Files of this kind can run code when opened. Download it anyway?');
		expect(downloadQuestion(theirs('x.html', { sharedBy: undefined }))).toBe('Another participant shared this file. Files of this kind can run code when opened. Download it anyway?');
		expect(downloadQuestionMany([theirs('x.html')])).toBe(downloadQuestion(theirs('x.html')));
		expect(downloadQuestionMany([theirs('x.html'), theirs('y.js')])).toBe('Bob shared 2 of these files. Files of this kind can run code when opened. Download them anyway?');
		expect(downloadQuestionMany([theirs('x.html'), theirs('y.js', { sharedBy: { id: 'c', name: 'Cy' } })])).toMatch(/^Other participants shared 2 of these files\./);
	});
});
