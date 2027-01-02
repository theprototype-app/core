import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { wireSource } from './helpers/wireSource.js';

// meshpaint-lazyonce: a dynamic import(...).then per wire message costs 1+ s on a busy page even when the module is
// already loaded (uv-peer-latency, #941). A message kind loads its module through lazyOnce (kept, called in the same task).
// The only import(...).then left in peerHandler belong to connection lifecycle or one-off events, listed here BY MODULE.
const src = wireSource();

/** modules that may still be loaded with import(...).then: not once per wire message (open / close / a one-off) */
const RARE = [
	'./inviteLinks.js', // one confirm per invite link seen
	'$lib/peerApproval', // abandon of an outbound request
	'./testPlayers/', // test-only bots
	'$lib/vr/agentComfort.js', // an agent-made object in a headset
	'$lib/sessionVolumes.js' // volumePeerOpened / drop on connection open and close
];

describe('wire handlers do not import() per message', () => {
	const lines = src.split('\n');
	const hits = lines.map((l, i) => ({ l, n: i + 1 })).filter(({ l }) => /\bimport\(/.test(l) && !/^\s*(\/\/|\/?\*)/.test(l)); // not a comment (a JSDoc type import is not a load)
	it('every import() in peerHandler is a lazyOnce loader or on the rare list', () => {
		const bad = hits.filter(({ l }) => !/lazyOnce\(/.test(l) && !RARE.some((r) => l.includes(r)));
		expect(bad.map(({ n, l }) => n + ': ' + l.trim())).toEqual([]);
	});
	it('the hot kinds go through lazyOnce', () => {
		for (const name of ['meshPaintLazy', 'decalStampLazy', 'uvEditorLazy', 'agentInboxLazy', 'sessionVolumesLazy', 'hostRelayLazy', 'agentPanelsLazy', 'confirmRelay']) {
			expect(src).toMatch(new RegExp('const ' + name + ' = lazyOnce\\('));
		}
		expect(src).toMatch(/meshPaintLazy\(\(m\) => \(kind == 'meshpaint'/);
		expect(src).toMatch(/decalStampLazy\(\(m\) => m\.applyRemoteDecalStamp/);
	});
	it('a failed meshpaint load is a wire error', () => {
		const line = lines.find((l) => l.includes('meshPaintLazy((m)'));
		expect(line).toMatch(/noteWireError\(conn\.peer, 'lazy:' \+ kind, e\)/);
	});
});
