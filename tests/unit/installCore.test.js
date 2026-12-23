// @ts-nocheck
// Plan 116: the pure half of the community install path (installCore.js): the check between verified files and
// their published record, the card's words, the display-only tag, the receiver's own toast, the AI proposal gate.
import { describe, test, expect } from 'vitest';
import * as B from '../../src/lib/community/bundleCore.js';
import * as I from '../../src/lib/community/installCore.js';
import { hashOf } from '../../src/lib/nodes/library/libraryState.js';

const ITEM = 'abc123def456ghi';
const OWNER = 'own123own123own';
const LIB = B.communityLib('alice', ITEM, 'door');
const CODE = `export default node({\n\tlib: "${LIB}",\n\tversion: "1.0.0",\n\tinputs: {},\n\toutputs: {},\n\trun() {}\n});\n`;
const obj = (name, children = []) => ({ uuid: 'u-' + name, type: 'Mesh', name, userData: {}, children });
const draft = (over = {}) => ({
	item: ITEM, owner: OWNER, kind: 'system', name: 'Door system', slug: 'door-system', version: '1.2.0', summary: 'A door.',
	tags: ['door'], license: 'MIT', appVersion: '2.5.0',
	nodes: [{ lib: LIB, version: '1.0.0', code: CODE }],
	panels: [{ id: 'doorpanel', spec: { title: 'Door', rows: [] }, script: 'on("open", () => {});\n' }],
	part: { format: 1, objects: [obj('door', [obj('handle')])], graphs: {} },
	...over
});
const listing = { id: ITEM, kind: 'system', title: 'Door system', handle: 'alice', joined: '2026-11-03T10:00:00Z', owner: OWNER };

async function kit(over) {
	const made = await B.buildBundle(draft(over));
	const read = await B.readBundle(made.bytes);
	const digest = await B.bundleDigest(read.files);
	const validation = await B.validateBundle(read.files);
	const record = { id: 'ver1', item: ITEM, owner: OWNER, version: '1.2.0', license: 'MIT', digest };
	return { made, read, digest, validation, record };
}

describe('checkKit: verified files against the published record', () => {
	test('a kit that matches passes', async () => {
		const k = await kit();
		expect(k.validation.ok).toBe(true);
		const r = I.checkKit({ listing, ...k });
		expect(r.ok).toBe(true);
	});
	test('a different digest is a mismatch (one byte changed in a node)', async () => {
		const k = await kit();
		const other = await kit({ nodes: [{ lib: LIB, version: '1.0.0', code: CODE + '// x\n' }] });
		expect(I.checkKit({ listing, ...other, record: k.record })).toMatchObject({ ok: false, code: 'mismatch', why: 'digest' });
	});
	test('a record without a digest is refused', async () => {
		const k = await kit();
		expect(I.checkKit({ listing, ...k, record: { ...k.record, digest: undefined } })).toMatchObject({ ok: false, code: 'mismatch' });
	});
	test('item, owner, version and kind must equal the record', async () => {
		const k = await kit();
		expect(I.checkKit({ listing: { ...listing, id: 'zzz' }, ...k })).toMatchObject({ ok: false, why: 'item' });
		expect(I.checkKit({ listing, ...k, record: { ...k.record, owner: 'someoneelse1' } })).toMatchObject({ ok: false, why: 'owner' });
		expect(I.checkKit({ listing: { ...listing, owner: undefined }, ...k, record: { ...k.record, owner: undefined } })).toMatchObject({ ok: false, why: 'owner' });
		expect(I.checkKit({ listing, ...k, record: { ...k.record, version: '1.3.0' } })).toMatchObject({ ok: false, why: 'version' });
		expect(I.checkKit({ listing: { ...listing, kind: 'node' }, ...k })).toMatchObject({ ok: false, why: 'kind' });
	});
	test('a deny-list naming the digest or any piece removes the kit', async () => {
		const k = await kit();
		expect(I.checkKit({ listing, ...k, denied: [k.digest] })).toMatchObject({ ok: false, code: 'removed' });
		expect(I.checkKit({ listing, ...k, denied: [k.validation.manifest.contents.nodes[0].hash] })).toMatchObject({ ok: false, code: 'removed' });
		expect(I.checkKit({ listing, ...k, denied: ['sha256-unrelated'] }).ok).toBe(true);
	});
	test('a kit with module code is refused with the modules words', async () => {
		const k = await kit();
		const files = new Map(k.read.files);
		const m = JSON.parse(new TextDecoder().decode(files.get('bundle.json')));
		m.modules = [{ id: 'x', code: 'evil()' }];
		files.set('bundle.json', new TextEncoder().encode(JSON.stringify(m)));
		const validation = await B.validateBundle(files);
		expect(I.checkKit({ listing, ...k, validation, digest: k.digest })).toMatchObject({ ok: false, code: 'modules' });
	});
	test('a kit packed by a newer app is refused as newer', async () => {
		const k = await kit({ appVersion: '9.0.0' });
		expect(I.checkKit({ listing, ...k, appVersion: '2.5.0' })).toMatchObject({ ok: false, code: 'newer' });
		expect(I.checkKit({ listing, ...k, appVersion: '9.0.0' }).ok).toBe(true);
	});
	test('a read that failed is a mismatch', async () => {
		const k = await kit();
		expect(I.checkKit({ listing, ...k, read: { ok: false } })).toMatchObject({ ok: false, code: 'mismatch' });
	});
});

describe('the card', () => {
	test('words from the record and the recomputed contents', async () => {
		const k = await kit();
		const c = I.cardModel({ listing, record: k.record, manifest: k.validation.manifest, as: 'scene' });
		expect(c.name).toBe('Door system');
		expect(c.ask).toEqual({ before: 'Add ', after: ' to this scene?' });
		expect(c.byline).toBe('By @alice (joined Nov 2026), version 1.2.0, licence MIT. From the community library: ThePrototype has not checked it.');
		expect(c.inside).toBe('Inside: 1 code node, 1 panel with code, 2 objects.');
		expect(c.sandbox).toBe('Its code runs in the sandbox. It cannot read your files, your account or the network.');
		expect(c.proposed).toBe('');
	});
	test('code inside the part data is listed and counted (the same texts the install records)', async () => {
		const { codeTextsIn } = await import('../../src/lib/sandbox/madeHere.js');
		const part = {
			elements: [{ object: { name: 'Door', uuid: 'a' } }],
			graphs: { a: { nodes: [{ type: 'Script', data: { label: 'Opener', code: 'api.log(1)' } }, { type: 'Script', data: { code: '  ' } }, { type: 'Script', data: { code: 'api.log(2)' } }] } },
			behaviours: [{ name: 'Spin', code: 'api.log(3)' }, { name: 'Copy', code: 'api.log(1)' }],
			hud: { elements: [{ title: 'Bar\u202e', code: 'api.log(4)' }] }
		};
		const rows = I.innerCode('part.json', part, new Set(['api.log(3)']));
		expect(rows.map((r) => r.text)).toEqual(['api.log(1)', 'api.log(2)', 'api.log(4)']);
		expect(rows.map((r) => r.file)).toEqual(['part.json: script 1 (named "Opener")', 'part.json: script 2 (named "Script")', 'part.json: script 3 (named "Bar")']);
		// nothing the install records is missing from the card (plus the texts already listed)
		const shown = new Set([...rows.map((r) => r.text), 'api.log(3)']);
		for (const t of codeTextsIn(part)) if (t.trim()) expect(shown.has(t)).toBe(true);
		const k = await kit();
		const c = I.cardModel({ listing, record: k.record, manifest: { ...k.validation.manifest, contents: { objects: 12 } }, as: 'scene', scripts: rows.length });
		expect(c.inside).toBe('Inside: 3 scripts, 12 objects.');
		expect(I.cardModel({ listing, record: k.record, manifest: { contents: { objects: 1 } }, as: 'scene', scripts: 1 }).inside).toBe('Inside: 1 script, 1 object.');
	});
	test('the inner code walk and the recording walk agree, and both say when they stopped early', async () => {
		const { codeTextsOf } = await import('../../src/lib/sandbox/madeHere.js');
		const both = (data) => {
			const flag = {};
			const rows = I.innerCode('part.json', data, new Set(), flag);
			const rec = codeTextsOf(data);
			expect(rows.map((r) => r.text)).toEqual([...new Set(rec.texts)]);
			expect(!!flag.capped).toBe(rec.capped);
			return { rows, capped: rec.capped };
		};
		// empty texts in front do not use up the count: the real script behind them is listed and recorded
		const padded = { list: Array.from({ length: 2500 }, () => ({ code: '' })), graphs: { a: { nodes: [{ data: { code: 'real()' } }] } } };
		expect(both(padded)).toMatchObject({ capped: false, rows: [{ text: 'real()' }] });
		// a script as deep as real object trees go is found
		let deep = { code: 'deep()' };
		for (let i = 0; i < 60; i++) deep = { children: [deep] };
		expect(both(deep)).toMatchObject({ capped: false, rows: [{ text: 'deep()' }] });
		// more texts than the walk takes, or deeper than a checked kit can be: capped, never silently short
		expect(both({ list: Array.from({ length: 2001 }, (_, i) => ({ code: 'f(' + i + ')' })) }).capped).toBe(true);
		for (let i = 0; i < 150; i++) deep = { x: deep };
		expect(both(deep).capped).toBe(true);
	});
	test('variants and the AI line', async () => {
		const k = await kit();
		const m = k.validation.manifest;
		expect(I.cardModel({ listing, record: k.record, manifest: m, as: 'mine' }).ask.after).toBe(' to My nodes?');
		expect(I.cardModel({ listing, record: k.record, manifest: m, as: 'open' }).ask).toEqual({ before: 'Open ', after: ' as a new scene?' });
		expect(I.cardModel({ listing, record: k.record, manifest: m, as: 'scene', by: 'Claude' }).proposed).toBe('Claude suggests adding "Door system" to this scene.');
	});
	test('hidden characters never reach the card', () => {
		const c = I.cardModel({ listing: { ...listing, title: 'Door\u202e metsys' }, record: { version: '1.0.0' }, manifest: {}, as: 'scene' });
		expect(c.name).toBe('Door metsys');
	});
	test('needs name official modules', async () => {
		const k = await kit();
		const m = { ...k.validation.manifest, needs: { modules: [{ id: 'manifold', version: '1.0.0' }], bundles: [] } };
		expect(I.cardModel({ listing, record: k.record, manifest: m, as: 'scene', moduleName: () => 'Mesh booleans' }).inside).toContain('Needs: Mesh booleans (official module).');
	});
	test('which press fits which kind', () => {
		expect(I.asFits('scene', 'system')).toBe(true);
		expect(I.asFits('open', 'system')).toBe(false);
		expect(I.asFits('mine', 'node')).toBe(true);
		expect(I.asFits('scene', 'scene')).toBe(false);
	});
});

describe('versions, links, tags, toasts', () => {
	test('pickVersion: number and id from the provider list; withdrawn is removed', () => {
		const list = [{ id: 'v2', version: '1.3.0' }, { id: 'v1', version: '1.2.0', yanked: true }];
		expect(I.pickVersion(list, { version: '1.3.0', versionId: 'v2' }).ok).toBe(true);
		expect(I.pickVersion(list, { version: '1.3.0', versionId: 'v1' })).toMatchObject({ ok: false, code: 'removed' });
		expect(I.pickVersion(list, { version: '1.2.0' })).toMatchObject({ ok: false, code: 'removed' });
	});
	test('readAsk refuses bad shapes', () => {
		expect(I.readAsk({ item: ITEM, version: '1.0.0', as: 'scene' }).ok).toBe(true);
		expect(I.readAsk({ item: '../x', version: '1.0.0' }).ok).toBe(false);
		expect(I.readAsk({ item: ITEM, version: '01.0.0' }).ok).toBe(false);
		expect(I.readAsk({ item: ITEM, version: '1.0.0', as: 'install' }).ok).toBe(false);
	});
	test('parseKitLink', () => {
		expect(I.parseKitLink('#kit=abc@1.2.0')).toEqual({ item: 'abc', version: '1.2.0' });
		expect(I.parseKitLink('#kit=abc')).toEqual({ item: 'abc', version: '' });
		expect(I.parseKitLink('#kit=abc@1.2.0&add=1')).toBe(null);
		expect(I.parseKitLink('#scene=abc')).toBe(null);
	});
	test('the tag is read back by shape only', () => {
		expect(I.readFrom({ item: ITEM, version: '1.2.0', digest: 'x', handle: 'a b', name: 'Door' })).toEqual({ item: ITEM, version: '1.2.0', digest: '', handle: '', name: 'Door' });
		expect(I.readFrom(Object.create({ item: ITEM, version: '1.2.0' }))).toBe(null);
		expect(I.sceneLine({ item: ITEM, version: '1.2.0', handle: 'alice', name: 'Door system' })).toBe('From the community: Door system by @alice 1.2.0');
	});
	test('a peer toast uses only what this device verified', async () => {
		const k = await kit();
		const tag = I.fromTag(listing, k.record, k.digest);
		const v = I.verifyFrom(tag, listing, [k.record]);
		expect(I.peerToast('Sam', v)).toBe('Sam added Door system by @alice (community).');
		// the sender's name for the kit is not used: a tag claiming another digest is unverified
		expect(I.peerToast('Sam', I.verifyFrom({ ...tag, digest: 'sha256-' + 'A'.repeat(43), name: 'Free money' }, listing, [k.record]))).toBe('Sam added code by someone else (community).');
		expect(I.peerToast('Sam', I.verifyFrom(tag, null, []))).toBe('Sam added code by someone else (community).');
	});
	test('kitsRunning counts distinct items', () => {
		expect(I.kitsRunning([{ item: 'a', version: '1.0.0' }, { item: 'a', version: '1.1.0' }, { item: 'b', version: '1.0.0' }, null]).size).toBe(2);
	});
});

describe('the AI proposal gate', () => {
	test('three per ten minutes, never again after Not now', () => {
		let t = 0;
		const g = I.proposalGate(() => t);
		for (let i = 0; i < 3; i++) {
			expect(g.check('a' + i)).toBe('');
			g.took('a' + i);
		}
		expect(g.check('a9')).toBe('busy');
		t = I.PROPOSALS_WINDOW_MS + 1;
		expect(g.check('a9')).toBe('');
		g.declined('a9');
		expect(g.check('a9')).toBe('declined');
	});
	test('seam codes never carry other words', () => {
		expect(I.seamCode('full')).toBe('full');
		expect(I.seamCode('viewer')).toBe('mismatch');
		expect(I.seamCode('<b>x</b>')).toBe('mismatch');
	});
});

describe('node entries', () => {
	test('keyed by lib@version, hash from the code, a changed byte refuses', async () => {
		const k = await kit();
		const tag = I.fromTag(listing, k.record, k.digest);
		const e = I.nodeEntries(k.validation.manifest, k.read.files, hashOf, tag);
		expect(Object.keys(e)).toEqual([LIB + '@1.0.0']);
		expect(e[LIB + '@1.0.0'].hash).toBe(hashOf(CODE));
		const files = new Map(k.read.files);
		files.set('nodes/door@1.0.0.js', new TextEncoder().encode(CODE + ' '));
		expect(I.nodeEntries(k.validation.manifest, files, hashOf, tag)).toBe(null);
	});
});

describe('the node library keeps the display-only tag', async () => {
	const { sortedLibrary } = await import('../../src/lib/nodes/library/libraryState.js');
	test('kept when shaped, dropped when not, never more fields', () => {
		const from = { item: ITEM, version: '1.2.0', digest: 'sha256-' + 'A'.repeat(43), handle: 'alice', name: 'Door system', extra: 'x' };
		const out = sortedLibrary({ [LIB + '@1.0.0']: { code: CODE, hash: hashOf(CODE), from }, 'std/a@1.0.0': { code: 'x', hash: 'h', from: { item: '../', version: '1' } } });
		expect(out[LIB + '@1.0.0'].from).toEqual({ item: ITEM, version: '1.2.0', digest: from.digest, handle: 'alice', name: 'Door system' });
		expect(out['std/a@1.0.0'].from).toBeUndefined();
	});
});
