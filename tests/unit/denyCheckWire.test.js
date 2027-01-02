// @ts-nocheck
// 116 moderation: the deny-list as the SERVER writes it. Piece hashes arrive as lower-case sha256 hex of the bytes
// (node file, panel script as UTF-8, asset); the app's own stamps are `sha256-<base64url>` of the same bytes. One
// form is compared (hex), converted at one seam (pieceKey), and a list in either form matches.
import { describe, it, expect } from 'vitest';
import { createHash } from 'node:crypto';
import { hashOf, pieceKey } from '../../src/lib/nodes/library/libraryState.js';
import { scanPayload, readList } from '../../src/lib/community/denyCheck.js';
import { checkKit } from '../../src/lib/community/installCore.js';

const hex = (/** @type {string} */ text) => createHash('sha256').update(Buffer.from(text, 'utf8')).digest('hex');
const NODE = 'node({\n\tinputs: [],\n\toutputs: [{ id: "v", name: "v", type: "number" }],\n\trun() { return { v: 7 }; }\n});\n';
const BAD = 'return { v: 41 + 1 };';
const PANEL = 'return "é panel";';
const scene = () => ({
	objects: [],
	graphs: { main: { nodes: [{ id: 'n1', type: 'script', data: { code: BAD } }] } },
	nodeLibrary: { 'by-alice-doorkit/door@1.0.0': { code: NODE, hash: hashOf(NODE) } },
	scenePanels: [{ id: 'p1', spec: {}, script: PANEL }]
});

describe('one piece form end to end', () => {
	it('pieceKey: the app stamp and the server hex of the same bytes are one key, both directions', () => {
		expect(pieceKey(hashOf(NODE))).toBe(hex(NODE));
		expect(pieceKey(hex(NODE))).toBe(hex(NODE));
		expect(pieceKey(hex(NODE).toUpperCase())).toBe(hex(NODE));
		expect(pieceKey(hashOf(PANEL))).toBe(hex(PANEL));
		for (const odd of ['', 'sha256-short', 'sha256-' + '!'.repeat(43), 'zz', null, 7, {}]) expect(pieceKey(odd)).toBe('');
	});
	it('a list in the server form (hex) names a script text, a node library text and a panel script', () => {
		const hit = scanPayload(scene(), readList({ v: 1, digests: [], pieces: [hex(BAD), hex(NODE), hex(PANEL)] }));
		expect(hit.codes.sort()).toEqual([BAD, NODE, PANEL].sort());
		expect(hit.panels).toBe(1);
	});
	it('a list in the app form still names the same texts', () => {
		const hit = scanPayload(scene(), readList({ pieces: [hashOf(BAD), hashOf(NODE), hashOf(PANEL)] }));
		expect(hit.codes.sort()).toEqual([BAD, NODE, PANEL].sort());
	});
	it('a node file text without its final line feed still matches the server hash of the packed file', () => {
		const s = scene();
		s.nodeLibrary['by-alice-doorkit/door@1.0.0'].code = NODE.replace(/\n$/, '');
		expect(scanPayload(s, readList({ pieces: [hex(NODE)] })).codes).toEqual([NODE.replace(/\n$/, '')]);
	});
	it('a hex piece of other bytes names nothing', () => {
		expect(scanPayload(scene(), readList({ pieces: [hex('other')] })).codes).toEqual([]);
	});
});

describe('install: a kit whose piece the server deny-lists is refused', () => {
	const digest = 'sha256-' + 'A'.repeat(43);
	const manifest = { item: 'abcdefghij12345', owner: 'u00000000000001', version: '1.0.0', kind: 'node', appVersion: '2.5.0', modules: [], contents: { nodes: [{ lib: 'by-alice-abcdefghij12345/door', version: '1.0.0', hash: hashOf(NODE) }], panels: [{ id: 'p1', hash: hashOf(PANEL) }], assets: [{ hash: hex('asset-bytes'), ext: 'png', bytes: 3 }] } };
	const base = { listing: { id: manifest.item, owner: manifest.owner, kind: 'node' }, record: { digest, item: manifest.item, version: '1.0.0' }, read: { ok: true }, digest, validation: { ok: true, manifest } };
	it('is fine with an empty list, and with a list that names other bytes', () => {
		expect(checkKit({ ...base, denied: [] })).toMatchObject({ ok: true });
		expect(checkKit({ ...base, denied: [hex('other'), hashOf('other'), 'junk', null] })).toMatchObject({ ok: true });
	});
	for (const [what, h] of [['node (hex)', hex(NODE)], ['panel (hex)', hex(PANEL)], ['asset (hex)', hex('asset-bytes')], ['node (stamp)', hashOf(NODE)], ['digest', digest]])
		it('refuses by ' + what, () => expect(checkKit({ ...base, denied: [h] })).toMatchObject({ ok: false, code: 'removed' }));
});
