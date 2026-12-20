// @ts-nocheck
// Community library, bundle format 1 (src/lib/community/bundleCore.js): the reader's refusals, the digest,
// the validator's refusals, the asset limits, the scan vectors, the licence matrix, the pack allow-list
// against the scene field table, the URL fields against the app's save fields, and the reserved lib prefix.
import { describe, test, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { zipSync } from 'fflate';
import * as B from '../../src/lib/community/bundleCore.js';
import { SCENE_FIELDS } from '../../src/lib/format/sceneFields.js';
import { COMMUNITY_PREFIX, isCommunityLib, planMineSave, libraryCatalog } from '../../src/lib/nodes/library/libraryCatalog.js';
import { registerNative, forgetNative } from '../../src/lib/nodes/library/nativeTable.js';
import { hashOf } from '../../src/lib/nodes/library/libraryState.js';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const enc = new TextEncoder();
const ITEM = 'abc123def456ghi';
const OWNER = 'own123own123own';
const LIB = B.communityLib('alice', ITEM, 'door');
const CODE = `export default node({\n\tlib: "${LIB}",\n\tversion: "1.0.0",\n\tinputs: {},\n\toutputs: {},\n\trun() {}\n});\n`;

// ---- fixtures: the smallest headers each type needs ----
function png(w = 8, h = 8, salt = 0) {
	const b = new Uint8Array(40);
	b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
	new DataView(b.buffer).setUint32(16, w);
	new DataView(b.buffer).setUint32(20, h);
	b[39] = salt;
	return b;
}
function wav(seconds, rate = 8000) {
	const b = new Uint8Array(44 + Math.ceil(seconds * rate));
	const dv = new DataView(b.buffer);
	b.set(enc.encode('RIFF'), 0);
	b.set(enc.encode('WAVEfmt '), 8);
	dv.setUint32(16, 16, true);
	dv.setUint16(20, 1, true);
	dv.setUint16(22, 1, true);
	dv.setUint32(24, rate, true);
	dv.setUint32(28, rate, true);
	dv.setUint16(32, 1, true);
	dv.setUint16(34, 8, true);
	b.set(enc.encode('data'), 36);
	dv.setUint32(40, b.length - 44, true);
	return b;
}
function glb(json, bin) {
	let j = enc.encode(JSON.stringify(json));
	while (j.length % 4) j = new Uint8Array([...j, 0x20]);
	const total = 20 + j.length + (bin ? 8 + bin.length : 0);
	const b = new Uint8Array(total);
	const dv = new DataView(b.buffer);
	b.set(enc.encode('glTF'), 0);
	dv.setUint32(4, 2, true);
	dv.setUint32(8, total, true);
	dv.setUint32(12, j.length, true);
	dv.setUint32(16, 0x4e4f534a, true);
	b.set(j, 20);
	if (bin) {
		dv.setUint32(20 + j.length, bin.length, true);
		dv.setUint32(24 + j.length, 0x004e4942, true);
		b.set(bin, 28 + j.length);
	}
	return b;
}

const obj = (name, children = []) => ({ uuid: 'u-' + name, type: 'Mesh', name, userData: {}, children });
function systemDraft(over = {}) {
	return {
		item: ITEM, owner: OWNER, kind: 'system', name: 'Door system', slug: 'door-system', version: '1.2.0', summary: 'A door that opens.',
		tags: ['door'], license: 'CC-BY-4.0', appVersion: '2.5.0', readme: '# Door\n\nPush to open.\n',
		nodes: [{ lib: LIB, version: '1.0.0', code: CODE }],
		panels: [{ id: 'doorpanel', spec: { title: 'Door', rows: [{ kind: 'button', label: 'Open' }] }, script: 'on("open", () => {});\n', values: { secret: 1 } }],
		part: { format: 1, objects: [obj('door', [obj('handle')])], graphs: {}, chat: [{ text: 'hi' }] },
		assets: [{ bytes: png(), ext: 'png', name: 'wood.png', kind: 'texture', license: 'CC-BY-4.0', source: 'Wood by Bob' }],
		...over
	};
}
async function built(over) {
	return (await B.buildBundle(systemDraft(over))).files;
}
/** Change bundle.json (and keep every other file). */
function withManifest(files, change) {
	const m = JSON.parse(new TextDecoder().decode(files.get('bundle.json')));
	change(m);
	const out = new Map(files);
	out.set('bundle.json', enc.encode(JSON.stringify(m)));
	return out;
}
function withJson(files, path, change) {
	const v = JSON.parse(new TextDecoder().decode(files.get(path)));
	const next = change(v) ?? v;
	const out = new Map(files);
	out.set(path, enc.encode(JSON.stringify(next)));
	return out;
}
const rules = (r) => r.problems.map((p) => p.rule);

/** A raw zip writer for the reader's vectors: stored entries, every header field can lie. */
function rawZip(entries, opts = {}) {
	const parts = [];
	const dir = [];
	let at = 0;
	const crc = (b) => {
		let c = 0xffffffff;
		for (const x of b) {
			c ^= x;
			for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
		}
		return (c ^ 0xffffffff) >>> 0;
	};
	for (const e of entries) {
		const name = enc.encode(e.name);
		const data = e.data ?? new Uint8Array(0);
		const f = { method: e.method ?? 0, flags: e.flags ?? 0, crc: e.crc ?? crc(e.plain ?? data), comp: data.length, size: e.size ?? (e.plain ?? data).length };
		const local = new Uint8Array(30 + name.length);
		const lv = new DataView(local.buffer);
		lv.setUint32(0, 0x04034b50, true);
		lv.setUint16(6, f.flags, true);
		lv.setUint16(8, f.method, true);
		lv.setUint32(14, f.crc, true);
		lv.setUint32(18, f.comp, true);
		lv.setUint32(22, e.localSize ?? f.size, true);
		lv.setUint16(26, name.length, true);
		local.set(e.localName ? enc.encode(e.localName) : name, 30);
		const cd = new Uint8Array(46 + name.length);
		const cv = new DataView(cd.buffer);
		cv.setUint32(0, 0x02014b50, true);
		cv.setUint16(8, f.flags, true);
		cv.setUint16(10, f.method, true);
		cv.setUint32(16, f.crc, true);
		cv.setUint32(20, f.comp, true);
		cv.setUint32(24, f.size, true);
		cv.setUint16(28, name.length, true);
		cv.setUint32(42, at, true);
		cd.set(name, 46);
		parts.push(local, data);
		dir.push(cd);
		at += local.length + data.length;
	}
	const cdSize = dir.reduce((n, d) => n + d.length, 0);
	const pre = opts.zip64Locator ? new Uint8Array(20) : new Uint8Array(0);
	if (opts.zip64Locator) new DataView(pre.buffer).setUint32(0, 0x07064b50, true);
	const end = new Uint8Array(22 + (opts.comment ?? 0));
	const ev = new DataView(end.buffer);
	ev.setUint32(0, 0x06054b50, true);
	ev.setUint16(8, opts.count ?? entries.length, true);
	ev.setUint16(10, opts.count ?? entries.length, true);
	ev.setUint32(12, cdSize + pre.length, true);
	ev.setUint32(16, at, true);
	ev.setUint16(20, opts.comment ?? 0, true);
	const all = [...parts, ...dir, pre, end, opts.trailing ?? new Uint8Array(0)];
	const out = new Uint8Array(all.reduce((n, p) => n + p.length, 0));
	let o = 0;
	for (const p of all) {
		out.set(p, o);
		o += p.length;
	}
	return out;
}
const MAN = { name: 'bundle.json', data: enc.encode('{}') };
const readRule = async (zip) => {
	const r = await B.readBundle(zip);
	expect(r.files.size).toBe(r.ok ? r.files.size : 0); // a refusal hands out nothing
	return r.ok ? 'ok' : r.problems[0].rule;
};

describe('readBundle: the only zip reader', () => {
	test('a kit zipped by the session zip writer reads back, stored or deflated', async () => {
		const files = await built();
		for (const level of [0, 9]) {
			const r = await B.readBundle(zipSync(Object.fromEntries(files), { level }));
			expect(r.problems).toEqual([]);
			expect([...r.files.keys()].sort()).toEqual([...files.keys()].sort());
			for (const [k, v] of files) expect(r.files.get(k)).toEqual(v);
		}
		expect(await readRule(rawZip([MAN]))).toBe('ok');
	});
	test('refuses a name outside the exact patterns', async () => {
		for (const name of ['../bundle.json', '/bundle.json', 'nodes\\x@1.0.0.js', 'assets/', 'nodes/', 'evil.js', 'index.html', 'assets/pic.svg', 'module.js', 'assets/' + 'a'.repeat(64) + '.svg',
			'assets/' + 'a'.repeat(64) + '.wasm', 'assets/' + 'a'.repeat(64) + '.json', 'nodes/x@1.0.0.js/../../y', 'Bundle.json', 'nodes/Door@1.0.0.js', 'nodes/door@1.0.js', 'bundle.json\u0000.png', 'panels/a.b.json'])
			expect(await readRule(rawZip([MAN, { name, data: enc.encode('x') }])), name).toBe('zip.name');
	});
	test('refuses duplicate names and names that differ only by case', async () => {
		expect(await readRule(rawZip([MAN, MAN]))).toBe('zip.duplicate');
		expect(await readRule(rawZip([MAN, { name: 'panels/Door.json', data: enc.encode('{}') }, { name: 'panels/door.json', data: enc.encode('{}') }]))).toBe('zip.twin');
	});
	test('refuses zip64, encryption, several disks, a comment and bytes that belong to no entry', async () => {
		expect(await readRule(rawZip([MAN], { zip64Locator: true }))).toBe('zip.zip64');
		expect(await readRule(rawZip([{ ...MAN, flags: 1 }]))).toBe('zip.encrypted');
		expect(await readRule(rawZip([{ ...MAN, flags: 8 }]))).toBe('zip.flags');
		expect(await readRule(rawZip([MAN], { comment: 4 }))).toBe('zip.shape');
		expect(await readRule(rawZip([MAN], { trailing: new Uint8Array(3) }))).toBe('zip.shape');
		expect(await readRule(rawZip([MAN], { count: 2 }))).toBe('zip.shape');
		const disk = rawZip([MAN]);
		new DataView(disk.buffer).setUint16(disk.length - 22 + 4, 1, true);
		expect(await readRule(disk)).toBe('zip.disks');
		expect(await readRule(rawZip([{ ...MAN, method: 12 }]))).toBe('zip.method');
		expect(await readRule(new Uint8Array(10))).toBe('zip.shape');
	});
	test('refuses a local header that disagrees with the directory, and a wrong checksum', async () => {
		expect(await readRule(rawZip([{ ...MAN, localName: 'bundle.jsoN' }]))).toBe('zip.local');
		expect(await readRule(rawZip([{ ...MAN, localSize: 1 }]))).toBe('zip.local');
		expect(await readRule(rawZip([{ ...MAN, crc: 7 }]))).toBe('zip.crc');
	});
	test('refuses sizes that lie; a bomb stops at the declared size', async () => {
		const zeros = new Uint8Array(40 * 1024 * 1024); // deflates to about 40 KB
		const z = zipSync({ 'bundle.json': zeros }, { level: 9 });
		const deflated = z.subarray(30 + 11, z.length - 22 - 46 - 11);
		expect(deflated.length).toBeLessThan(200_000);
		// declared 1000 bytes, inflates to 40 MB: stopped at the declared size
		expect(await readRule(rawZip([{ name: 'bundle.json', data: deflated, method: 8, size: 1000, plain: zeros.subarray(0, 1000) }]))).toBe('zip.bomb');
		// declared over the type's cap: refused before any inflate
		expect(await readRule(rawZip([{ name: 'bundle.json', data: deflated, method: 8, size: zeros.length, plain: new Uint8Array(1) }]))).toBe('zip.cap');
		// declares more than it holds
		const small = zipSync({ 'bundle.json': enc.encode('{}') }, { level: 9 });
		expect(await readRule(rawZip([{ name: 'bundle.json', data: small.subarray(41, small.length - 22 - 57), method: 8, size: 500, plain: enc.encode('{}') }]))).toBe('zip.sizes');
		expect(await readRule(rawZip([{ name: 'bundle.json', data: enc.encode('{}'), size: 5 }]))).toBe('zip.sizes');
		expect(await readRule(rawZip([{ name: 'bundle.json', data: new Uint8Array([1, 2, 3, 4]), method: 8, size: 10 }]))).toBe('zip.inflate');
	});
	test('refuses more entries than the cap and a file over its type cap', async () => {
		const many = [MAN];
		for (let i = 0; i < B.LIMITS.entries; i++) many.push({ name: `panels/p${i}.json`, data: enc.encode('{}') });
		expect(await readRule(rawZip(many))).toBe('zip.entries');
		expect(await readRule(rawZip([MAN, { name: 'nodes/big@1.0.0.js', data: new Uint8Array(B.LIMITS.nodeBytes + 1) }]))).toBe('zip.cap');
	});
});

describe('bundleDigest', () => {
	test('is the same after a re-zip and changes with one byte or one name', async () => {
		const files = await built();
		const d = await B.bundleDigest(files);
		expect(d).toMatch(/^sha256-[A-Za-z0-9_-]{43}$/);
		const a = await B.readBundle(zipSync(Object.fromEntries(files), { level: 0 }));
		const b = await B.readBundle(zipSync(Object.fromEntries([...files].reverse()), { level: 9 }));
		expect(await B.bundleDigest(a.files)).toBe(d);
		expect(await B.bundleDigest(b.files)).toBe(d);
		const flipped = new Map(files);
		const readme = files.get('README.md').slice();
		readme[0] ^= 1;
		flipped.set('README.md', readme);
		expect(await B.bundleDigest(flipped)).not.toBe(d);
		const moved = new Map(files);
		moved.delete('panels/doorpanel.json');
		moved.set('panels/doorpanel2.json', files.get('panels/doorpanel.json'));
		expect(await B.bundleDigest(moved)).not.toBe(d);
		expect(await B.bundleDigest(new Map([['evil.js', enc.encode('x')]]))).toBe('');
	});
	test('a node stamp is the node library hash of the same text', async () => {
		expect(await B.hashStamp(CODE)).toBe(hashOf(CODE));
	});
});

describe('buildBundle + validateBundle', () => {
	test('a packed system kit passes, and what never travels was left out', async () => {
		const files = await built();
		const v = await B.validateBundle(files);
		expect(v.problems).toEqual([]);
		expect(v.ok).toBe(true);
		const text = (p) => new TextDecoder().decode(files.get(p));
		expect(text('panels/doorpanel.json')).not.toContain('values');
		expect(text('part.json')).not.toContain('chat');
		expect(v.manifest.credits).toEqual(['Wood by Bob (CC-BY-4.0)']);
		expect(B.summarize(v.manifest)).toEqual({ nodes: 1, panels: 1, objects: 2, assets: 1, bytes: 40, needs: [] });
		expect(B.scanBundle(files)).toEqual([]);
	});
	test('a node kit and a scene kit pass', async () => {
		const node = await B.buildBundle(systemDraft({ kind: 'node', part: undefined, panels: [], assets: [], license: 'MIT' }));
		expect((await B.validateBundle(node.files)).problems).toEqual([]);
		const scene = await B.buildBundle(systemDraft({ kind: 'scene', part: undefined, needs: { modules: [{ id: 'mesh-booleans', version: '1.0.0' }] },
			session: { id: 'x', name: 'S', format: 1, objects: [obj('a')], graphs: {}, modules: ['mesh-booleans'], chats: [], workspace: {}, nodeLibrary: {}, thumbnail: 'data:image/png;base64,AA' } }));
		expect((await B.validateBundle(scene.files)).problems).toEqual([]);
		const s = JSON.parse(new TextDecoder().decode(scene.files.get('session.json')));
		expect(Object.keys(s).sort()).toEqual(['format', 'graphs', 'modules', 'name', 'objects']);
	});
	test('the counts are recomputed: a bundle.json that says otherwise is refused', async () => {
		const files = await built();
		expect(rules(await B.validateBundle(withManifest(files, (m) => (m.contents.objects = 1))))).toContain('contents.objects');
		expect(rules(await B.validateBundle(withManifest(files, (m) => (m.contents.assets = []))))).toContain('assets.unlisted');
		expect(rules(await B.validateBundle(withManifest(files, (m) => (m.contents.nodes = []))))).toContain('nodes.unlisted');
		expect(rules(await B.validateBundle(withManifest(files, (m) => (m.contents.panels = []))))).toContain('panels.unlisted');
		expect(rules(await B.validateBundle(withManifest(files, (m) => (m.contents.assets[0].bytes = 9))))).toContain('assets.row');
	});
	test('refuses module code, other kits, unknown fields and a bad manifest', async () => {
		const files = await built();
		const bad = async (change) => rules(await B.validateBundle(withManifest(files, change)));
		expect(await bad((m) => (m.modules = [{ id: 'x', code: 'alert(1)' }]))).toContain('manifest.modules');
		expect(await bad((m) => (m.needs.bundles = [{ item: 'x' }]))).toContain('manifest.needs.bundles');
		expect(await bad((m) => (m.needs.modules = [{ id: 'https://x/y.js', version: '1.0.0' }]))).toContain('manifest.needs.modules');
		expect(await bad((m) => (m.needs.modules = [{ id: 'a', version: '1.0.0', url: 'x' }]))).toContain('manifest.needs.modules');
		expect(await bad((m) => (m.entry = 'module.js'))).toContain('manifest.key');
		expect(await bad((m) => (m.format = 2))).toContain('manifest.format');
		expect(await bad((m) => (m.license = 'GPL-3.0'))).toContain('manifest.license');
		expect(await bad((m) => (m.version = '1.0'))).toContain('manifest.version');
		expect(await bad((m) => (m.slug = 'Door'))).toContain('manifest.slug');
		expect(await bad((m) => (m.tags = ['a', 'b', 'c', 'd', 'e', 'f', 'g']))).toContain('manifest.tags');
		expect(await bad((m) => (m.name = 'x'.repeat(81)))).toContain('manifest.name');
		expect(await bad((m) => (m.item = '../x'))).toContain('manifest.item');
		expect(await bad((m) => (m.kind = 'module'))).toContain('manifest.kind');
		expect(await bad((m) => (m.kind = 'scene'))).toContain('kind.files');
		expect(rules(await B.validateBundle(new Map([...files, ['evil.js', enc.encode('x')]])))).toContain('name');
		expect(rules(await B.validateBundle(new Map([...files, ['session.json', enc.encode('{}')]])))).toContain('kind.files');
	});
	test('refuses bidi and zero-width text in names, summary, tags and readme; packing strips it', async () => {
		const files = await built();
		for (const ch of ['\u202e', '\u200b', '\u2066', '\ufeff', '\u0007']) {
			expect(rules(await B.validateBundle(withManifest(files, (m) => (m.name = 'Door' + ch + 'x'))))).toContain('text.hidden');
			expect(rules(await B.validateBundle(withManifest(files, (m) => (m.summary = 'a' + ch + 'b'))))).toContain('text.hidden');
			expect(rules(await B.validateBundle(new Map([...files, ['README.md', enc.encode('hi ' + ch)]])))).toContain('text.hidden');
		}
		expect(rules(await B.validateBundle(withJson(files, 'part.json', (p) => void (p.objects[0].name = 'a\u202eb'))))).toContain('text.hidden');
		const packed = await B.buildBundle(systemDraft({ name: 'Do\u202eor', summary: 'a\u200bb', readme: 'x\u2066y' }));
		expect(packed.manifest.name).toBe('Door');
		expect((await B.validateBundle(packed.files)).problems).toEqual([]);
	});
	test('node ids: only this listing\'s by- prefix, and the bytes must match the hash', async () => {
		const files = await built();
		expect(rules(await B.validateBundle(withManifest(files, (m) => (m.contents.nodes[0].lib = 'std/door'))))).toContain('nodes.row');
		expect(rules(await B.validateBundle(withManifest(files, (m) => (m.contents.nodes[0].lib = 'mine/door'))))).toContain('nodes.row');
		expect(rules(await B.validateBundle(withManifest(files, (m) => (m.contents.nodes[0].lib = 'by-alice-otheritem/door'))))).toContain('nodes.row');
		const changed = new Map(files);
		changed.set('nodes/door@1.0.0.js', enc.encode(CODE + '// more\n'));
		expect(rules(await B.validateBundle(changed))).toContain('nodes.hash');
		const html = await built({ nodes: [{ lib: LIB, version: '1.0.0', code: '<script>alert(1)</script>' }] });
		expect(rules(await B.validateBundle(html))).toContain('nodes.text');
	});
	test('no network on load: links and data: URLs are refused wherever they sit', async () => {
		const files = await built();
		const part = async (change) => rules(await B.validateBundle(withJson(files, 'part.json', change)));
		for (const url of ['https://evil.example/x.glb', 'http://evil.example', '//evil.example/x', 'data:text/html,<script>', 'data:image/svg+xml,<svg>', 'javascript:alert(1)', 'blob:https://x/1', 'file:///etc/passwd', ' wss://x', 'HTTPS://X', 'ipfs://x'])
			expect(await part((p) => void (p.objects[0].userData.anything = url)), url).toContain('url');
		expect(await part((p) => void (p.objects[0].userData.deep = [{ a: { b: 'https://x' } }]))).toContain('url');
		expect(await part((p) => void (p.objects[0].userData.mapDataUrl = 'data:image/png;base64,AAAA'))).not.toContain('url');
		expect(await part((p) => void (p.objects[0].userData.note = 'see docs at example dot com'))).toEqual([]);
		expect(await part((p) => void (p.graphs = { scene: { nodes: [{ data: { code: '// a comment\nreturn 1;' } }], edges: [] } }))).toEqual([]);
		expect(rules(await B.validateBundle(withJson(files, 'panels/doorpanel.json', (p) => void (p.spec.rows[0].icon = 'https://x/i.png'))))).toContain('url');
		// the URL fields table: a path under such a key must be a file of this kit
		for (const key of B.URL_FIELDS) expect(await part((p) => void (p.objects[0].userData[key] = 'models/chair.glb')), key).toContain('url');
		expect(await part((p) => void (p.objects[0].userData.src = 'assets/' + 'a'.repeat(64) + '.png'))).toEqual([]);
	});
	test('the pack allow-list: a field that does not travel is refused at install', async () => {
		const files = await built();
		expect(rules(await B.validateBundle(withJson(files, 'part.json', (p) => void (p.chats = []))))).toContain('pack.field');
		expect(rules(await B.validateBundle(withJson(files, 'part.json', (p) => void (p.objects[0].userData.grants = { ai: true }))))).toContain('pack.never');
		expect(rules(await B.validateBundle(withJson(files, 'panels/doorpanel.json', (p) => void (p.values = { a: 1 }))))).toContain('pack.field');
		expect(rules(await B.validateBundle(withJson(files, 'panels/doorpanel.json', (p) => void (p.spec.values = { a: 1 }))))).toContain('pack.never');
		const scene = (await B.buildBundle(systemDraft({ kind: 'scene', part: undefined, session: { format: 1, objects: [obj('a')] } }))).files;
		for (const [key, verdict] of Object.entries(B.PACK_FIELDS.scene)) {
			if (key === 'objects' || key === 'modules') continue;
			const r = rules(await B.validateBundle(withJson(scene, 'session.json', (s) => void (s[key] = 1))));
			expect(r.includes('pack.field') || r.includes('pack.never'), key).toBe(verdict === 'drop');
		}
		expect(rules(await B.validateBundle(withJson(scene, 'session.json', (s) => void (s.modules = ['towers']))))).toContain('scene.modules');
	});
	test('assets: the name is the hash, the first bytes are the type, the limits hold', async () => {
		const withAsset = async (bytes, ext, over = {}) => rules(await B.validateBundle((await B.buildBundle(systemDraft({ assets: [{ bytes, ext, name: 'a.' + ext, ...over }] }))).files));
		expect(await withAsset(png(), 'png')).toEqual([]);
		expect(await withAsset(png(4096, 4096), 'png')).toEqual([]);
		expect(await withAsset(png(4097, 8), 'png')).toContain('assets.limit');
		expect(await withAsset(png(), 'jpg')).toContain('assets.limit'); // a png named .jpg
		expect(await withAsset(enc.encode('<svg onload=alert(1)>'), 'png')).toContain('assets.limit');
		expect(await withAsset(enc.encode('<html>'), 'glb')).toContain('assets.limit');
		expect(await withAsset(wav(5), 'wav')).toEqual([]);
		expect(await withAsset(wav(601), 'wav')).toContain('assets.limit');
		expect(await withAsset(glb({ asset: { version: '2.0' }, nodes: [{}], meshes: [] }), 'glb')).toEqual([]);
		expect(await withAsset(glb({ buffers: [{ uri: 'https://evil.example/b.bin', byteLength: 1 }] }), 'glb')).toContain('assets.limit');
		expect(await withAsset(glb({ images: [{ uri: 'tex.png' }] }), 'glb')).toContain('assets.limit');
		expect(await withAsset(glb({ nodes: Array.from({ length: B.LIMITS.glbNodes + 1 }, () => ({})) }), 'glb')).toContain('assets.limit');
		expect(await withAsset(glb({ materials: Array.from({ length: B.LIMITS.glbMaterials + 1 }, () => ({})) }), 'glb')).toContain('assets.limit');
		expect(await withAsset(glb({ images: [{ mimeType: 'image/png', bufferView: 0 }], bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: 40 }] }, png(5000, 8)), 'glb')).toContain('assets.limit');
		expect(await withAsset(glb({ images: [{ mimeType: 'image/png', bufferView: 0 }], bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: 40 }] }, png()), 'glb')).toEqual([]);
		// a renamed file: the name no longer is the hash of the bytes
		const files = await built();
		const [path] = [...files.keys()].filter((k) => k.startsWith('assets/') && k.endsWith('.png'));
		const swapped = new Map(files);
		swapped.set(path, png(8, 8, 1));
		expect(rules(await B.validateBundle(swapped))).toContain('assets.hash');
	});
	test('assetProblem reads each picture type by its header', () => {
		expect(B.imageSize(png(300, 200), 'png')).toEqual({ w: 300, h: 200 });
		const jpg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xc0, 0, 11, 8, 0x01, 0x00, 0x02, 0x00, 3, 0, 0, 0, 0]);
		expect(B.imageSize(jpg, 'jpg')).toEqual({ w: 512, h: 256 });
		const webp = new Uint8Array(30);
		webp.set(enc.encode('RIFF'), 0);
		webp.set(enc.encode('WEBPVP8X'), 8);
		webp.set([0xff, 0x0f, 0], 24); // 4096 wide
		webp.set([0x00, 0x10, 0], 27); // 4097 high
		expect(B.imageSize(webp, 'webp')).toEqual({ w: 4096, h: 4097 });
		expect(B.assetProblem('webp', webp)).toMatch(/4096/);
		expect(B.assetProblem('svg', enc.encode('<svg>'))).toMatch(/type/);
		expect(B.assetProblem('mp3', enc.encode('not sound at all'))).toMatch(/sound/);
		expect(B.assetProblem('ogg', enc.encode('not sound at all'))).toMatch(/sound/);
	});
	test('the licence matrix', async () => {
		const M = B.licenseVerdict;
		for (const kit of B.LICENSES) expect(M('CC0-1.0', kit)).toBe('ok');
		expect(M('CC0', 'MIT')).toBe('ok');
		expect(M('CC-BY-4.0', 'CC-BY-4.0')).toBe('credit');
		expect(M('CC-BY-4.0', 'MIT')).toBe('block');
		expect(M('CC-BY-4.0', 'CC0-1.0')).toBe('block');
		for (const other of ['MIT', 'CC-BY-SA-4.0', 'CC-BY-NC-4.0', 'GPL-3.0', 'proprietary']) for (const kit of B.LICENSES) expect(M(other, kit)).toBe('block');
		for (const kit of B.LICENSES) expect(M(undefined, kit)).toBe('ask');
		expect(M('CC0-1.0', 'GPL-3.0')).toBe('block');
		expect(rules(await B.validateBundle(await built({ license: 'MIT' })))).toContain('license');
		const files = await built();
		expect(rules(await B.validateBundle(withManifest(files, (m) => (m.credits = []))))).toContain('license.credit');
	});
});

describe('scanBundle', () => {
	const A = 'a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8s9T0u1V2w3X4';
	// key shapes are put together here so that no scanner reads this file as holding one
	const HITS = {
		'key.provider': ['sk-' + 'ant-api03-' + A, 'sk-' + 'proj-' + A, 'AI' + 'za' + A.slice(0, 35), 'hf' + '_' + A.slice(0, 34)],
		'key.cloud': ['AK' + 'IA' + 'ABCDEFGHIJKLMNOP'],
		'key.sourcehost': ['gh' + 'p_' + A.slice(0, 36), 'github' + '_pat_' + A.slice(0, 44), 'gl' + 'pat-' + A.slice(0, 20)],
		'key.chat': ['xo' + 'xb-' + '1234567890-abcdefghij', 'https://hooks.slack' + '.com/services/T000/B000/' + A.slice(0, 24)],
		'key.pem': ['-----BEGIN RSA ' + 'PRIVATE KEY-----', '-----BEGIN ' + 'PRIVATE KEY-----'],
		'key.jwt': ['ey' + 'JhbGciOiJIUzI1NiJ9.' + 'ey' + 'JzdWIiOiIxMjM0In0.' + A.slice(0, 20)],
		'key.bearer': ['Authorization: ' + 'Bearer ' + A.slice(0, 24), '"authorization": "' + 'Bearer ' + A.slice(0, 24)],
		'url.password': ['https://bob:' + 'hunter2' + '@example.com/x', 'postgres://u:' + 'p' + '@db/x'],
		'app.invite': ['https://theprototype.app/?s=abc123&invite=' + A.slice(0, 16)],
		'app.session': ['theprototype.app/?s=abc123xyz'],
		'app.rejoin': ['rejoinTicket: "' + A.slice(0, 24) + '"'],
		'pii.email': ['bob.smith@example.co.uk'],
		'pii.phone': ['+44 20 7946 0958', '(555) 010-9999 ext'.replace('(555) ', '+1 555 ')],
		'pii.homepath': ['/Users/' + 'bob/Documents/x', 'C:\\Users\\' + 'bob\\x', '/home/' + 'bob/x'],
		'pii.network': ['192.168.' + '1.20', '10.' + '0.0.5', '172.' + '16.4.4'],
		'pii.address': ['221 Baker Street', '1600 Pennsylvania Avenue']
	};
	const MISSES = ['const speed = 10.5;', 'version 1.2.3.4 of 11.0.0.1', 'sk-short', 'a@b', 'tasks-and-keys', 'eyJ only one part', 'Bearer of news', 'https://example.com/a:b', 'by-alice-abc/door@1.0.0',
		'position 12 34 56', 'color #AKIA', 'see ?s=1', 'x = 5 Street', '2026-12-21 10:30:00', '172.32.1.1 is public', 'home sweet home', 'begin private key'];
	test('every rule has a vector that hits', () => {
		expect(Object.keys(HITS).sort()).toEqual(B.SCAN_RULES.map((r) => r.rule).sort());
		for (const [rule, list] of Object.entries(HITS)) for (const text of list) expect(B.scanText('let x = "' + text + '";', 'w').map((f) => f.rule), text.slice(0, 12)).toContain(rule);
	});
	test('ordinary code and text is not flagged', () => {
		for (const text of MISSES) expect(B.scanText(text, 'w'), text).toEqual([]);
		expect(B.scanText(CODE, 'w')).toEqual([]);
	});
	test('a block finding never repeats the secret; severities are as the plan lists them', () => {
		const secret = HITS['key.provider'][0];
		const f = B.scanText(secret, 'nodes/x')[0];
		expect(f).toMatchObject({ rule: 'key.provider', severity: 'block', where: 'nodes/x' });
		expect(f.excerpt.length).toBeLessThan(12);
		expect(secret).not.toBe(f.excerpt);
		for (const r of B.SCAN_RULES) expect(r.severity).toBe(r.rule.startsWith('pii.') ? 'warn' : 'block');
	});
	test('it reads node code, panels, object user data, the readme, the summary and .glb text', async () => {
		const key = HITS['key.sourcehost'][0];
		const where = async (over) => B.scanBundle((await B.buildBundle(systemDraft(over))).files).filter((f) => f.severity === 'block').map((f) => f.where.split('/')[0].split('.')[0]);
		expect(await where({ nodes: [{ lib: LIB, version: '1.0.0', code: CODE + '// ' + key + '\n' }] })).toContain('nodes');
		expect(await where({ panels: [{ id: 'p', spec: { title: key }, script: '' }] })).toContain('panels');
		expect(await where({ panels: [{ id: 'p', spec: {}, script: 'const k = "' + key + '";' }] })).toContain('panels');
		expect(await where({ part: { objects: [{ ...obj('a'), userData: { token: key } }] } })).toContain('part');
		expect(await where({ readme: 'my key ' + key })).toContain('README');
		expect(await where({ summary: key })).toContain('bundle');
		expect(await where({ assets: [{ bytes: glb({ asset: { copyright: key, generator: 'x' } }), ext: 'glb' }] })).toContain('assets');
		expect(await where({ assets: [{ bytes: glb({ nodes: [{ extras: { note: key } }] }), ext: 'glb' }] })).toContain('assets');
		// a key split by JSON escapes is read from the parsed string
		const files = await built();
		const escaped = new Map(files);
		escaped.set('part.json', enc.encode(JSON.stringify({ objects: [obj('a')] }).replace('"u-a"', '"' + [...key].map((c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0')).join('') + '"')));
		expect(B.scanBundle(escaped).map((f) => f.rule)).toContain('key.sourcehost');
		const warn = B.scanBundle((await B.buildBundle(systemDraft({ readme: 'mail me: ' + HITS['pii.email'][0] }))).files);
		expect(warn).toEqual([{ rule: 'pii.email', severity: 'warn', where: 'README.md', excerpt: HITS['pii.email'][0] }]);
	});
});

describe('the tables cannot fall behind the app', () => {
	test('PACK_FIELDS.scene has a verdict for exactly the keys of the scene field table', () => {
		expect(Object.keys(B.PACK_FIELDS.scene).sort()).toEqual(SCENE_FIELDS.map((f) => f.key).sort());
		for (const v of Object.values(B.PACK_FIELDS.scene)) expect(['pack', 'drop']).toContain(v);
		// never packed, whatever the table says
		for (const key of ['chats', 'chatRefs', 'chat', 'annotations', 'workspace', 'scenePanels', 'library', 'id', 'gameId']) expect(B.PACK_FIELDS.scene[key]).toBe('drop');
		for (const key of ['values', 'peers', 'chat', 'notes', 'grants', 'invite', 'rejoin', 'history', 'versions', 'cloudId', 'prefs']) expect(B.PACK_FIELDS.never).toContain(key);
	});
	test('URL_FIELDS lists every ...Url / ...Src / ...Uri / ...Href field the app saves on an object', () => {
		const found = new Set();
		const walk = (dir) => {
			for (const name of readdirSync(dir)) {
				const p = join(dir, name);
				if (statSync(p).isDirectory()) walk(p);
				else if (/\.(js|svelte)$/.test(name) && !name.includes('.generated.')) for (const m of readFileSync(p, 'utf8').matchAll(/\b(?:userData|data)\??\.([A-Za-z]*(?:Url|URL|Src|Uri|URI|Href))\b/g)) found.add(m[1]);
			}
		};
		walk(join(ROOT, 'src/lib'));
		walk(join(ROOT, 'src/components'));
		expect(found.size).toBeGreaterThan(0);
		expect([...found].filter((k) => !B.URL_FIELDS.includes(k)).sort()).toEqual([]);
	});
	test('bundleCore.js imports nothing (the Worker vendors it byte for byte)', () => {
		const src = readFileSync(join(ROOT, 'src/lib/community/bundleCore.js'), 'utf8');
		expect(src).not.toMatch(/^\s*import\b|\bimport\s*\(|\brequire\s*\(/m);
		expect(src).not.toMatch(/\b(document|window|localStorage|indexedDB|fetch)\b\s*[.(]/);
	});
});

describe('the reserved by- lib prefix', () => {
	test('one value in both files; My nodes refuses it; the shipped library never lists it', () => {
		expect(COMMUNITY_PREFIX).toBe(B.COMMUNITY_LIB_PREFIX);
		expect(isCommunityLib(LIB)).toBe(true);
		expect(B.isCommunityLib(LIB + '@1.0.0')).toBe(true);
		expect(isCommunityLib('std/math')).toBe(false);
		expect(isCommunityLib('mine/by-me')).toBe(false);
		expect(B.communityLib('Alice_B!', ITEM, 'door')).toBe(`by-alice-b-${ITEM}/door`);
		expect(planMineSave(CODE)).toMatchObject({ ok: false });
		const hash = registerNative(LIB + '@1.0.0', CODE, () => ({}));
		// the same text under another lib is listed: only the prefix keeps the first one out
		const twin = registerNative('zz/door@1.0.0', CODE.replace(LIB, 'zz/door'), () => ({}));
		try {
			expect(libraryCatalog().some((i) => i.lib === 'zz/door')).toBe(true);
			expect(libraryCatalog().some((i) => isCommunityLib(i.lib))).toBe(false);
		} finally {
			forgetNative(hash);
			forgetNative(twin);
		}
	});
});
