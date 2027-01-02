// @ts-nocheck (test doubles are loose on purpose)
// 116: the library browser shows rows written by other people. These rows hold the cleaning rules.
import { describe, it, expect, vi } from 'vitest';
import {
	plainText,
	pictureUrl,
	pictureRule,
	libraryRow,
	libraryListing,
	libraryVersion,
	kitContents,
	insideWords,
	compareVersions,
	kitActions,
	searchLibrary,
	readListing,
	reportKit,
	REPORT_REASONS,
	LIBRARY_KINDS
} from '../../src/lib/community/libraryBrowse.js';
import { setLibraryProvider, libraryProvider } from '../../src/lib/cloudHooks.js';
import { get } from 'svelte/store';

const row = { id: 'abc123def456ghi', kind: 'system', title: 'Door system', summary: 'Opens.', handle: 'alice', tags: ['door'], thumb: 'https://cdn.example/t.webp', license: 'MIT', version: '1.2.0' };

describe('library rows', () => {
	it('plain text: one line, capped, no hidden direction or zero-width characters', () => {
		expect(plainText('a\u202Eb\u200Bc\u2066d\uFEFF  e\n f', 50)).toBe('abcd e f');
		expect(plainText('x'.repeat(300), 80).length).toBe(80);
		expect(plainText('a\nb', 50, true)).toBe('a\nb');
		for (const odd of [null, 7, {}, ['a'], { toString: () => 'x' }]) expect(plainText(odd, 50)).toBe('');
	});
	it('pictures are https addresses or nothing', () => {
		expect(pictureUrl('https://cdn.example/a.webp')).toBe('https://cdn.example/a.webp');
		for (const bad of ['http://cdn.example/a.webp', 'javascript:alert(1)', 'data:image/png;base64,AAAA', '//cdn.example/a', 'https://u:p@cdn.example/a', 'blob:https://x/1', '', null, {}])
			expect(pictureUrl(bad), String(bad)).toBe('');
	});
	it('keeps a good row and drops what does not fit', () => {
		expect(libraryRow(row)).toEqual({ ...row, featured: false, official: false });
		expect(libraryRow({ ...row, id: '../x' })).toBe(null);
		expect(libraryRow({ ...row, id: 7 })).toBe(null);
		expect(libraryRow({ ...row, kind: 'module' })).toBe(null);
		expect(libraryRow({ ...row, kind: 'constructor' })).toBe(null);
		expect(libraryRow({ ...row, title: '\u200B' })).toBe(null);
		expect(libraryRow(null)).toBe(null);
		const odd = libraryRow({ ...row, handle: '<b>x</b>', license: 'GPL', version: '1.2', thumb: 'javascript:x', tags: ['a', 7, 'b'.repeat(99), 'c', 'd', 'e', 'f', 'g'], featured: 'yes', official: 1 });
		expect(odd).toMatchObject({ handle: '', license: '', version: '', thumb: '', featured: false, official: false });
		expect(odd?.tags.length).toBe(6);
		expect(odd?.tags[1].length).toBe(24);
	});
	it('a listing adds pictures, the joined month and the hold flag', () => {
		const l = libraryListing({ ...row, joined: '2026-11-03 10:00:00Z', shots: ['https://cdn.example/1.webp', 'http://x/2', 'javascript:x', ...Array(9).fill('https://cdn.example/n.webp')], hold: true });
		expect(l?.joined).toBe('2026-11');
		expect(l?.shots).toEqual(['https://cdn.example/1.webp', 'https://cdn.example/n.webp']);
		const many = libraryListing({ ...row, shots: Array.from({ length: 30 }, (_, i) => `https://cdn.example/${i}.webp`) });
		expect(many?.shots.length).toBe(6);
		expect(l?.shots.every((s) => s.startsWith('https://cdn.example/'))).toBe(true);
		expect(l?.hold).toBe(true);
		expect(libraryListing({ ...row, joined: 'soon' })?.joined).toBe('');
	});
	it('a version: number pattern, day, contents from the manifest', () => {
		const manifest = { contents: { nodes: [{}, {}, {}, {}], panels: [{}, {}], objects: 12, assets: [{ bytes: 1100000 }, { bytes: 1100000 }, { bytes: 2000 }] }, needs: { modules: [{ id: 'mesh-booleans', version: '1.0.0' }, { id: '<x>', version: '1' }] } };
		const v = libraryVersion({ id: 'v1', version: '1.2.0', created: '2026-12-01 09:00:00Z', license: 'MIT', changes: 'Fix\u202E hinge', readme: '# Hi\u200B', manifest });
		expect(v).toMatchObject({ id: 'v1', version: '1.2.0', day: '2026-12-01', license: 'MIT', changes: 'Fix hinge', readme: '# Hi', yanked: false });
		expect(v?.contents).toEqual({ nodes: 4, panels: 2, objects: 12, assets: 3, bytes: 2202000, needs: [{ id: 'mesh-booleans', version: '1.0.0' }] });
		expect(insideWords(v.contents)).toBe('4 code nodes, 2 panels with code, 12 objects, 3 files (2.1 MB)');
		expect(insideWords(kitContents({ contents: { nodes: [{}] } }))).toBe('1 code node');
		expect(insideWords(kitContents(null))).toBe('');
		expect(insideWords(kitContents({ contents: { nodes: -4, objects: 'many', assets: 'x' } }))).toBe('');
		expect(libraryVersion({ id: 'v1', version: '1.2.0-beta' })).toBe(null);
		expect(libraryVersion({ id: 'v 1', version: '1.2.0' })).toBe(null);
	});
	it('versions compare by number', () => {
		expect(['1.9.0', '1.10.0', '0.9.9', '1.10.1'].sort(compareVersions)).toEqual(['1.10.1', '1.10.0', '1.9.0', '0.9.9']);
	});
	it('actions by kind (the plan table)', () => {
		expect(kitActions('node').map((a) => a.label)).toEqual(['Add to My nodes', 'Add to scene']);
		expect(kitActions('system').map((a) => a.label)).toEqual(['Add to scene', 'Open']);
		expect(kitActions('scene').map((a) => a.label)).toEqual(['Open']);
		expect(kitActions('module')).toEqual([]);
		expect(LIBRARY_KINDS.map((k) => k.label)).toEqual(['Scenes', 'Systems', 'Nodes']);
		expect(REPORT_REASONS.map((r) => r.label)).toEqual(['Spam', 'Not safe for work', 'Stolen', 'Illegal', 'Harmful code', 'Other']);
	});
});

describe('library rows: what a stranger can do with them', () => {
	it('nothing shown twice: tags, pictures, rows and versions are unique after cleaning', async () => {
		expect(libraryRow({ ...row, tags: ['x', 'x ', 'x\u200b', 'y'] })?.tags).toEqual(['x', 'y']);
		expect(libraryListing({ ...row, shots: ['https://cdn.example/a.webp', 'https://CDN.example/a.webp', 'https://cdn.example/a.webp'] })?.shots).toEqual(['https://cdn.example/a.webp']);
		const twice = await searchLibrary({ search: async () => [row, { ...row, title: 'Second' }, { ...row, id: 'other1' }] }, {});
		expect(twice.items.map((i) => [i.id, i.title])).toEqual([[row.id, 'Door system'], ['other1', 'Door system']]);
		const versions = async () => [{ id: 'v1', version: '1.0.0' }, { id: 'v1', version: '1.1.0' }, { id: 'v2', version: '1.0.0' }, { id: 'v3', version: '01.0.0' }, { id: 'v4', version: '1.2.0' }];
		const l = await readListing({ get: async () => row, versions }, row.id);
		expect(l.versions.map((v) => [v.id, v.version])).toEqual([['v4', '1.2.0'], ['v1', '1.0.0']]);
	});
	it('a version number has one spelling', () => {
		for (const bad of ['01.0.0', '1.00.0', '1.0.01', '1.0', '1.0.0.0', 'v1.0.0', '1.0.0 ', '1.0.0-rc1']) expect(libraryVersion({ id: 'v', version: bad }), bad).toBe(null);
		expect(libraryVersion({ id: 'v', version: '0.0.0' })?.version).toBe('0.0.0');
		expect(libraryVersion({ id: 'v', version: '10.20.30' })?.version).toBe('10.20.30');
	});
	it('pictures: never this page, a literal or local address, or an odd port', () => {
		const rule = { own: 'app.example' };
		for (const bad of ['https://app.example/api/logout?x=1', 'https://localhost/x', 'https://localhost:8443/x', 'https://192.168.1.1/', 'https://[::1]/', 'https://0x7f.1/', 'https://2130706433/', 'https://printer.local/a', 'https://nas.lan/a', 'https://intranet/a', 'https://cdn.example:8443/a.webp', 'https://cdn.example.:443@evil/']) // leakcheck: allow (private-address refusal vector)
			expect(pictureUrl(bad, rule), bad).toBe('');
		expect(pictureUrl('https://cdn.example/a.webp', rule)).toBe('https://cdn.example/a.webp');
		expect(pictureUrl('https://cdn.example:443/a.webp', rule)).toBe('https://cdn.example/a.webp');
		expect(pictureUrl('https://app.example:8443/a', { own: 'app.example:8443' })).toBe('');
	});
	it('pictures: when the provider names its picture hosts, only those', async () => {
		const provider = { pictureHosts: ['cdn.example', 'not a host', 7], search: async () => [{ ...row, thumb: 'https://tracker.example/p.gif' }, { ...row, id: 'two', thumb: 'https://cdn.example/t.webp' }] };
		expect(pictureRule(provider).hosts).toEqual(['cdn.example']);
		expect((await searchLibrary(provider, {})).items.map((i) => i.thumb)).toEqual(['', 'https://cdn.example/t.webp']);
		const l = await readListing({ ...provider, get: async () => ({ ...row, shots: ['https://cdn.example/1.webp', 'https://tracker.example/2.gif'] }), versions: async () => [] }, row.id);
		expect(l.listing?.shots).toEqual(['https://cdn.example/1.webp']);
	});
	it('a name must have something to read in it', () => {
		for (const blank of ['\u3164\u3164', '\u115F', '\u2800\u2800', '\u034F', '\u{E0041}\u{E0042}', '\uFE0F', '...', ' - ']) expect(libraryRow({ ...row, title: blank }), JSON.stringify(blank)).toBe(null);
		expect(libraryRow({ ...row, title: 'A\u3164B' })?.title).toBe('AB');
		expect(plainText('ab\u{1F600}', 3)).toBe('ab');
	});
	it('a readme keeps its lines whatever the line ends are', () => {
		expect(libraryVersion({ id: 'v', version: '1.0.0', readme: '# A\rtext\r\n- b' })?.readme).toBe('# A\ntext\n- b');
	});
	it('only the first part of an over-long value is read, and counts must be believable', () => {
		const t0 = performance.now();
		expect(plainText('a\u200b'.repeat(4e6), 80).length).toBe(80);
		const big = kitContents({ contents: { nodes: Array(5000).fill({}), objects: 1e21, assets: [{ bytes: 1e300 }] }, needs: { modules: Array.from({ length: 200000 }, (_, i) => ({ id: 'm' + 'x'.repeat(500) + i, version: '1.0.0' })) } });
		expect(performance.now() - t0).toBeLessThan(1500);
		expect(big).toMatchObject({ nodes: 0, objects: 0, assets: 1, bytes: 0 });
		expect(big.needs.length).toBeLessThanOrEqual(20);
		expect(insideWords(big)).toBe('1 file');
	});
});

describe('library provider calls', () => {
	it('search cleans its options and rows, and never shows another kind under a chip', async () => {
		const search = vi.fn(async () => ({ items: [row, { ...row, id: 'n1', kind: 'node' }, { bad: 1 }, null], more: true }));
		const r = await searchLibrary({ search }, { q: '  Door\u202E  KIT ', kind: 'system', sort: 'likes', page: -3 });
		expect(search).toHaveBeenCalledWith({ q: 'door kit', kind: 'system', sort: 'recent', page: 1 });
		expect(r.items.map((i) => i.id)).toEqual([row.id]);
		expect(r).toMatchObject({ more: true, error: false });
		expect((await searchLibrary({ search: async () => [row] }, {})).items.length).toBe(1);
		expect(await searchLibrary({ search: async () => { throw new Error('x'); } }, {})).toEqual({ items: [], more: false, error: true });
		expect((await searchLibrary({ search: async () => 'nope' }, {})).items).toEqual([]);
	});
	it('a listing must be the one asked for; versions newest first, yanked last', async () => {
		const versions = async () => [{ id: 'a', version: '1.9.0' }, { id: 'b', version: '1.10.0' }, { id: 'c', version: '2.0.0', yanked: true }, { id: 'd' }];
		const ok = await readListing({ get: async () => row, versions }, row.id);
		expect(ok.listing?.title).toBe('Door system');
		expect(ok.versions.map((v) => v.version)).toEqual(['1.10.0', '1.9.0', '2.0.0']);
		expect((await readListing({ get: async () => ({ ...row, id: 'other' }), versions }, row.id)).listing).toBe(null);
		const get_ = vi.fn();
		expect((await readListing({ get: get_, versions }, '../etc')).listing).toBe(null);
		expect(get_).not.toHaveBeenCalled();
		expect(await readListing({ get: async () => { throw new Error('x'); }, versions }, row.id)).toEqual({ listing: null, versions: [], error: true });
	});
	it('a report needs a listed reason and sends plain capped text', async () => {
		const report = vi.fn(async () => ({ ok: true }));
		expect((await reportKit({ report }, row.id, 'because', 'x')).ok).toBe(false);
		expect(report).not.toHaveBeenCalled();
		expect(await reportKit({ report }, row.id, 'malicious', ' it\u202E reads files ' + 'x'.repeat(900))).toEqual({ ok: true, text: 'Report sent. Thank you.' });
		expect(report.mock.calls[0][0]).toBe(row.id);
		expect(report.mock.calls[0][1]).toBe('malicious');
		expect(report.mock.calls[0][2].length).toBe(500);
		expect(report.mock.calls[0][2].startsWith('it reads files')).toBe(true);
		expect((await reportKit({}, row.id, 'spam', '')).ok).toBe(false);
		expect((await reportKit({ report: async () => { throw new Error('x'); } }, row.id, 'spam', '')).ok).toBe(false);
		expect(await reportKit({ report: async () => ({ ok: false, error: 'You already reported this kit.' }) }, row.id, 'spam', '')).toEqual({ ok: false, text: 'You already reported this kit.' });
	});
});

describe('setLibraryProvider', () => {
	it('takes a whole provider or nothing', () => {
		const whole = { search() {}, get() {}, versions() {}, fetchBundle() {} };
		setLibraryProvider(whole);
		expect(get(libraryProvider)).toBe(whole);
		for (const half of [{ search() {} }, { ...whole, fetchBundle: 'x' }, 'provider', 7, null]) {
			setLibraryProvider(half);
			expect(get(libraryProvider)).toBe(null);
		}
	});
});
