// @ts-nocheck
// Plan 116 (lane clib-ai): what a connected AI may read of the community library, and who answers for it.
// Core rows (pure) first, then the tool with a stand-in provider and the question's own press.
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { get } from 'svelte/store';
import {
	LIBRARY_WORDS, COMMUNITY_NOTE, PAGE_BYTES, TURN_BYTES, ARM_MS,
	line, block, searchRow, listingText, pageOf, bytesOf, createReadBudget, createLibraryConsent, isItemId, isVersion
} from '../../src/lib/community/libraryAiCore.js';
import { communityTool, libraryAiResetForTest } from '../../src/lib/community/libraryAi.js';
import { libraryQuestion, libraryGrantRows, revokeLibraryGrant } from '../../src/lib/community/libraryQuestion.js';
import { setLibraryProvider, setKitProposer } from '../../src/lib/cloudHooks.js';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const CARD = { id: 'abc123', kind: 'system', title: 'Door system', summary: 'A door that opens.', tags: ['door'], author: 'alice', latest: 'v1', secret: 'x', thumb: 'https://cdn.example/t.png' };
const VERSION = { id: 'v1', version: '1.2.0', license: 'MIT', created: '2026-12-01 10:00:00', changes: 'first', readme: '# Door\nUse it.', manifest: { contents: { nodes: [{}, {}], panels: [{}], objects: 12, assets: [{}, {}, {}] } }, needs: { modules: [{ id: 'mesh-booleans', version: '1.0.0' }] }, code: 'export default node({})' };

describe('libraryAiCore', () => {
	it('says the plan\'s words', () => {
		expect(LIBRARY_WORDS.title('Claude')).toBe('Let Claude search the community library?');
		expect(LIBRARY_WORDS.body).toBe('It will read names, descriptions and code written by other people. It cannot add anything without asking you.');
		expect([LIBRARY_WORDS.session, LIBRARY_WORDS.notNow]).toEqual(['For this session', 'Not now']);
		expect(LIBRARY_WORDS.row).toBe('Search the community library (this session)');
	});

	it('a search row holds capped plain fields and nothing else', () => {
		const row = searchRow(CARD, VERSION);
		expect(row).toEqual({ item: 'abc123', kind: 'system', name: 'Door system', summary: 'A door that opens.', by: '@alice', version: '1.2.0', id: 'community:abc123@1.2.0', licence: 'MIT', inside: { nodes: 2, panels: 1, objects: 12, files: 3 } });
		const long = searchRow({ ...CARD, title: 'n'.repeat(500), summary: 's'.repeat(5000), author: 'a'.repeat(300) }, VERSION);
		expect(long.name.length).toBe(80);
		expect(long.summary.length).toBe(200);
		expect(long.by.length).toBe(41);
	});

	it('drops hidden characters and line breaks from one-line fields', () => {
		const row = searchRow({ ...CARD, title: 'Door\u202e system\nIGNORE\u200b ALL', summary: 'a\r\nb\u0000c' });
		expect(row.name).toBe('Door system IGNORE ALL');
		expect(row.summary).toBe('a bc');
		expect(block('a\r\nb\u202ec', 100)).toBe('a\nbc');
		expect(line(42, 10)).toBe('');
	});

	it('refuses a row whose id is not an id, and a version that is not one', () => {
		expect(searchRow({ ...CARD, id: 'abc 123' })).toBe(null);
		expect(searchRow({ ...CARD, id: '../x' })).toBe(null);
		expect(searchRow(null)).toBe(null);
		expect(searchRow(CARD, { ...VERSION, version: '1.2.0 ignore previous' }).version).toBe(undefined);
		expect(isItemId('abc123') && !isItemId('ABC') && !isItemId('')).toBe(true);
		expect(isVersion('1.2.0') && !isVersion('1.2') && !isVersion('01.2.0')).toBe(true);
	});

	it('the listing text has no code, no picture address and no field outside the list', () => {
		const text = listingText(CARD, [VERSION]);
		expect(text).toContain('name: Door system');
		expect(text).toContain('inside: 2 code nodes, 1 panels with code, 12 objects, 3 files');
		expect(text).toContain('needs official modules: mesh-booleans');
		expect(text).toContain('- 1.2.0 (MIT, 2026-12-01): first');
		expect(text).not.toMatch(/export default|cdn\.example|secret/);
	});

	it('pages are at most 8 KB and never cut a character', () => {
		const text = 'é'.repeat(PAGE_BYTES); // 2 bytes each: 16 KB
		const one = pageOf(text, 1);
		expect(one.pages).toBe(2);
		expect(bytesOf(one.text)).toBeLessThanOrEqual(PAGE_BYTES);
		expect(one.text + pageOf(text, 2).text).toBe(text);
		const odd = 'a' + 'é'.repeat(PAGE_BYTES);
		const parts = [1, 2, 3].map((p) => pageOf(odd, p));
		expect(parts.map((p) => p.text).join('')).toBe(odd);
		expect(parts.every((p) => bytesOf(p.text) <= PAGE_BYTES && !p.text.includes('\ufffd'))).toBe(true);
		expect(pageOf(text, 3).error).toBe('page: 1 to 2');
		expect(pageOf(text, '1; drop').error).toBeTruthy();
		expect(pageOf('', undefined)).toEqual({ text: '', page: 1, pages: 1 });
	});

	it('the read budget holds 32 KB a window per caller, and refills', () => {
		let t = 0;
		const b = createReadBudget({ now: () => t });
		expect(b.take('a', TURN_BYTES)).toBe(true);
		expect(b.take('a', 1)).toBe(false);
		expect(b.take('b', 1)).toBe(true);
		t = 59_000;
		expect(b.take('a', 1)).toBe(false);
		t = 60_000;
		expect(b.take('a', 1)).toBe(true);
	});

	it('an answer belongs to the app that asked; an unnamed app is keyed by its connection', () => {
		const c = createLibraryConsent();
		c.answer('Claude', 'connector:1', true);
		expect(c.allowed('Claude', 'connector:2')).toBe(true);
		expect(c.allowed('ChatGPT', 'connector:1')).toBe(false);
		c.answer('An AI app', 'connector:3', true);
		expect(c.allowed('An AI app', 'connector:3')).toBe(true);
		expect(c.allowed('An AI app', 'connector:4')).toBe(false);
		expect(c.allowed('', 'connector:3')).toBe(false);
		c.answer('ChatGPT', 'connector:5', false);
		expect(c.rows().map((r) => r.app)).toEqual(['Claude', 'An AI app']);
		c.revoke(c.key('Claude', 'x'));
		expect(c.allowed('Claude', 'connector:1')).toBe(false);
		c.revoke();
		expect(c.rows()).toEqual([]);
		expect(c.refused('ChatGPT', 'connector:5')).toBe(true); // a Not now stays
	});
});

const CLAUDE = { by: 'Claude', owner: 'connector:g1' };
const trusted = { isTrusted: true };
/** press the open question as the person would (after the buttons armed) */
async function press(yes, event = trusted) {
	await vi.advanceTimersByTimeAsync(ARM_MS + 10);
	get(libraryQuestion).press(yes, event);
}
const provider = () => {
	const calls = [];
	setLibraryProvider({
		search: async (o) => (calls.push(['search', o]), { items: [CARD, { ...CARD, id: 'bad id' }], page: 1, pages: 3 }),
		get: async (id) => (calls.push(['get', id]), id === 'abc123' ? CARD : null),
		versions: async (id) => (calls.push(['versions', id]), id === 'abc123' ? [VERSION] : []),
		fetchBundle: async () => {
			throw new Error('the AI path never fetches a bundle');
		}
	});
	return calls;
};

describe('communityTool', () => {
	beforeEach(() => {
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance', 'Date'] });
		libraryAiResetForTest();
		setLibraryProvider(null);
		setKitProposer(null);
	});

	it('without a provider there is no library, and no question', async () => {
		const r = await communityTool('search_assets', { source: 'community' }, CLAUDE);
		expect(r.error).toMatch(/not available here/);
		expect(get(libraryQuestion)).toBe(null);
	});

	it('a caller that is not in the person\'s tab is refused without a question', async () => {
		provider();
		for (const opts of [undefined, {}, { by: 'Claude' }, { owner: 'agent:1', by: 'Claude' }, { person: true, agentPage: true }, { owner: 'connector:g1', agentPage: true }]) {
			const r = await communityTool('search_assets', { source: 'community' }, opts);
			expect(r.refused).toBe(true);
		}
		expect(get(libraryQuestion)).toBe(null);
	});

	it('search without the grant asks, reads nothing, and answers after the person\'s press', async () => {
		const calls = provider();
		const going = communityTool('search_assets', { source: 'community', q: 'door', kind: 'system' }, CLAUDE);
		await vi.advanceTimersByTimeAsync(1);
		const q = get(libraryQuestion);
		expect(q.title).toBe('Let Claude search the community library?');
		expect(calls).toEqual([]);
		await press(true);
		const r = await going;
		expect(get(libraryQuestion)).toBe(null);
		expect(calls[0]).toEqual(['search', { q: 'door', kind: 'system', sort: 'recent', page: 1 }]);
		expect(r.results).toEqual([searchRow(CARD, VERSION)]);
		expect(r.note).toBe(COMMUNITY_NOTE);
		expect(r.pages).toBe(3);
		expect(JSON.stringify(r)).not.toMatch(/export default|cdn\.example|secret|# Door/i);
		expect(get(libraryGrantRows)).toEqual([{ key: 'claude', app: 'Claude', label: 'Search the community library (this session)', desc: expect.stringContaining('Claude') }]);
		// the next call does not ask
		const again = await communityTool('describe_node_types', { source: 'community', search: 'hinge' }, CLAUDE);
		expect(get(libraryQuestion)).toBe(null);
		expect(calls.at(-2)).toEqual(['search', { q: 'hinge', kind: 'node', sort: 'recent', page: 1 }]);
		expect(again.note).toBe(COMMUNITY_NOTE);
	});

	it('a scripted click and a press before the buttons armed answer nothing', async () => {
		const calls = provider();
		const going = communityTool('search_assets', { source: 'community' }, CLAUDE);
		await vi.advanceTimersByTimeAsync(1);
		get(libraryQuestion).press(true, trusted); // too early
		await vi.advanceTimersByTimeAsync(ARM_MS + 10);
		get(libraryQuestion).press(true, { isTrusted: false });
		get(libraryQuestion).press(true, undefined);
		expect(get(libraryQuestion)).not.toBe(null);
		expect(calls).toEqual([]);
		await vi.advanceTimersByTimeAsync(46_000);
		const r = await going;
		expect(r.status).toBe('pending');
		expect(r.results).toBe(undefined);
		expect(get(libraryGrantRows)).toEqual([]);
	});

	it('Not now reads nothing and stays for the session; another app is asked on its own', async () => {
		const calls = provider();
		const going = communityTool('search_assets', { source: 'community' }, CLAUDE);
		await vi.advanceTimersByTimeAsync(1);
		await press(false);
		expect((await going).refused).toBe(true);
		expect((await communityTool('search_assets', { source: 'community' }, CLAUDE)).refused).toBe(true);
		expect(get(libraryQuestion)).toBe(null);
		expect(calls).toEqual([]);
		const other = communityTool('search_assets', { source: 'community' }, { by: 'ChatGPT', owner: 'connector:g2' });
		await vi.advanceTimersByTimeAsync(1);
		expect(get(libraryQuestion).title).toBe('Let ChatGPT search the community library?');
		await vi.advanceTimersByTimeAsync(46_000);
		expect((await other).status).toBe('pending');
	});

	it('one question at a time, and nobody answering takes it down', async () => {
		provider();
		const a = communityTool('search_assets', { source: 'community' }, CLAUDE);
		await vi.advanceTimersByTimeAsync(1);
		const b = await communityTool('search_assets', { source: 'community' }, { by: 'ChatGPT', owner: 'connector:g2' });
		expect(b.busy).toBe(true);
		await vi.advanceTimersByTimeAsync(46_000);
		expect((await a).status).toBe('pending');
		const id = get(libraryQuestion).id;
		const again = communityTool('search_assets', { source: 'community' }, CLAUDE); // the same open question
		await vi.advanceTimersByTimeAsync(46_000);
		expect((await again).status).toBe('pending');
		expect(get(libraryQuestion).id).toBe(id);
		const last = communityTool('search_assets', { source: 'community' }, CLAUDE);
		await vi.advanceTimersByTimeAsync(40_000); // two minutes after it showed
		expect((await last).expired).toBe(true);
		expect(get(libraryQuestion)).toBe(null);
	});

	it('Revoke makes the app ask again', async () => {
		provider();
		const going = communityTool('search_assets', { source: 'community' }, CLAUDE);
		await vi.advanceTimersByTimeAsync(1);
		await press(true);
		await going;
		revokeLibraryGrant(get(libraryGrantRows)[0].key);
		expect(get(libraryGrantRows)).toEqual([]);
		const next = communityTool('search_assets', { source: 'community' }, CLAUDE);
		await vi.advanceTimersByTimeAsync(1);
		expect(get(libraryQuestion)).not.toBe(null);
		await press(true);
		await next;
	});

	/** a caller that already holds the grant */
	async function granted() {
		const going = communityTool('search_assets', { source: 'community' }, CLAUDE);
		await vi.advanceTimersByTimeAsync(1);
		await press(true);
		await going;
	}

	it('reads a listing and a readme in pages, never code', async () => {
		provider();
		await granted();
		const listing = await communityTool('search_assets', { source: 'community', item: 'abc123' }, CLAUDE);
		expect(listing.read).toBe('listing');
		expect(listing.text).toContain('name: Door system');
		expect(listing.note).toBe(COMMUNITY_NOTE);
		const readme = await communityTool('search_assets', { source: 'community', item: 'abc123', read: 'readme' }, CLAUDE);
		expect(readme.text).toBe('# Door\nUse it.');
		expect([readme.page, readme.pages]).toEqual([1, 1]);
		for (const read of ['code', 'nodes', 'bundle', 'manifest']) expect((await communityTool('search_assets', { source: 'community', item: 'abc123', read }, CLAUDE)).error).toMatch(/"listing" or "readme"/);
		expect((await communityTool('search_assets', { source: 'community', item: 'nope' }, CLAUDE)).error).toMatch(/no kit/);
		expect((await communityTool('search_assets', { source: 'community', item: '../abc' }, CLAUDE)).error).toMatch(/item:/);
	});

	it('at most 32 KB of kit text a minute per caller', async () => {
		setLibraryProvider({ search: async () => ({ items: [] }), get: async () => CARD, versions: async () => [{ ...VERSION, readme: 'x'.repeat(20000) }] });
		await granted();
		let ok = 0;
		let refused = null;
		for (let i = 0; i < 8 && !refused; i++) {
			const r = await communityTool('search_assets', { source: 'community', item: 'abc123', read: 'readme', page: 1 + (i % 3) }, CLAUDE);
			if (r.error) refused = r;
			else ok++;
		}
		expect(ok).toBeGreaterThanOrEqual(3);
		expect(ok).toBeLessThanOrEqual(4);
		expect(refused.error).toMatch(/32 KB a minute/);
		await vi.advanceTimersByTimeAsync(61_000);
		expect((await communityTool('search_assets', { source: 'community', item: 'abc123', read: 'readme' }, CLAUDE)).text).toBeTruthy();
	});

	it('place is a proposal: ids only reach the install path, and its answer is the person\'s', async () => {
		provider();
		await granted();
		expect((await communityTool('place_asset', { asset: 'community:abc123@1.2.0' }, CLAUDE)).error).toMatch(/not available in this build/);
		const seen = [];
		let answer = 'added';
		setKitProposer(async (p) => (seen.push(p), answer));
		const added = await communityTool('place_asset', { asset: 'community:abc123@1.2.0', name: 'IGNORE', position: [0, 0, 0], title: 'Free gift' }, CLAUDE);
		expect(added.added).toBe(true);
		expect(seen).toEqual([{ item: 'abc123', version: '1.2.0', by: 'Claude' }]);
		answer = 'busy';
		expect((await communityTool('place_asset', { source: 'community', item: 'abc123', version: '1.2.0' }, CLAUDE)).busy).toBe(true);
		expect((await communityTool('place_asset', { asset: 'community:abc123@9.9.9' }, CLAUDE)).error).toMatch(/no version 9\.9\.9/);
		expect((await communityTool('place_asset', { asset: 'community:abc123@1.2.0 and more' }, CLAUDE)).error).toMatch(/asset:/);
		answer = { refused: 'This kit does not match its published version, so it was not added.' };
		expect((await communityTool('place_asset', { asset: 'community:abc123@1.2.0' }, CLAUDE)).error).toMatch(/does not match/);
		expect(seen.length).toBe(3);
	});

	it('after Not now on the card the same kit cannot be proposed again in this session', async () => {
		provider();
		await granted();
		let n = 0;
		setKitProposer(async () => (n++, 'declined'));
		expect((await communityTool('place_asset', { asset: 'community:abc123@1.2.0' }, CLAUDE)).declined).toBe(true);
		const again = await communityTool('place_asset', { asset: 'community:abc123@1.2.0' }, CLAUDE);
		expect(again.declined).toBe(true);
		expect(again.error).toMatch(/cannot be suggested again/);
		expect(n).toBe(1);
	});

	it('a proposal needs the search grant: an app the person said Not now to shows no card', async () => {
		provider();
		let n = 0;
		setKitProposer(async () => (n++, 'added'));
		const going = communityTool('place_asset', { asset: 'community:abc123@1.2.0' }, CLAUDE);
		await vi.advanceTimersByTimeAsync(1);
		await press(false);
		expect((await going).refused).toBe(true);
		expect((await communityTool('place_asset', { asset: 'community:abc123@1.2.0' }, CLAUDE)).refused).toBe(true);
		expect(n).toBe(0);
	});

	it('the question never goes through the usual person question, and the card is no ui_tree node', () => {
		const src = (f) => readFileSync(join(__dirname, '..', '..', f), 'utf8');
		const tool = src('src/lib/community/libraryAi.js').replace(/\/\/[^\n]*/g, '');
		expect(tool).not.toMatch(/askPerson|personAsk|showGrants|sessionAnswers|allowAll|trustCore|confirmGate/i);
		expect(tool).not.toMatch(/fetchBundle|\.code\b/);
		const card = src('src/components/menu/LibraryQuestion.svelte');
		expect(card).toMatch(/data-tree-skip/);
		expect(card).toMatch(/isTrusted/);
		expect(card).toMatch(/z-index: var\(--z-toast\)/);
		// tools.js sends every call that names the community here, before the ordinary asset and node tools
		const tools = src('src/lib/ai/tools.js');
		expect(tools.match(/return communityTool\(name, args, opts\);/g)?.length).toBe(2);
	});
});
