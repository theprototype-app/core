// result-hints-profile (7 Dec 2026): hints inside tool ANSWERS name only tools the caller's profile lists.
// The agent package tells its page the names it listed (tpAgent.setListing); a hint names a tool through
// sayTool / sayCall where it is built. One generic row per profile over every tool name there is, the real
// package listings (basic, compact), the gap note at the agentCore boundary, and a ratchet over the sources:
// a new hint that writes a tool name into a literal instead of saying it fails here.
import { describe, it, expect, afterEach } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { FAMILY_ACTIONS, ALTERNATIVE, NOT_IN_PROFILE, UNLISTED_WORDS, setCallerListing, sayCall, sayTool, takeProfileGap, callerListing } from '../../src/lib/agent/toolFamilies.js';
import { createAgentCore } from '../../src/lib/agent/agentCore.js';
import { matchRecording } from '../../src/lib/ai/perfRecordCore.js';
import { listed, unlistedMentions, NOT_IN_PROFILE as PKG_NOT_IN_PROFILE } from '../../tools/agent/src/toolProfile.js';
import { compactView } from '../../tools/agent/src/catalog.js';
import { bridgeTools } from '../../tools/agent/src/mcpTools.js';
import { chatTools } from '../../tools/agent/src/chat.js';

const catalog = JSON.parse(readFileSync(new URL('../../tools/agent/catalog.json', import.meta.url), 'utf8'));
const builtins = [...bridgeTools('browser'), ...chatTools()];
const fine = catalog.tools;
/** every tool name a hint could name: the host catalog, the bridge's own, every family member, the alternatives */
const ALL = [...new Set([...fine.map((/** @type {any} */ t) => t.name), ...builtins.map((t) => t.name), ...Object.values(FAMILY_ACTIONS).flatMap((a) => Object.values(a)), ...Object.keys(ALTERNATIVE)])];
/** the names each profile lists, as the bridge computes them (mcpServer listing()) */
const LISTINGS = {
	basic: listed([...builtins, ...fine], 'basic').map((t) => t.name),
	compact: [...builtins, ...compactView(fine).tools].map((t) => t.name)
};
/** the unlisted tools a text names; a quoted action value ({action: 'list_materials'}) is data, not a tool name */
const say = (/** @type {string} */ text, /** @type {string[]} */ shown) => unlistedMentions(text.replace(/'[^']*'/g, "''"), ALL, new Set(shown));

afterEach(() => {
	setCallerListing(null);
	takeProfileGap();
});

describe('sayCall / sayTool: per profile, every tool name', () => {
	it('full (no listing): every name and its fields verbatim, nothing noted', () => {
		expect(callerListing()).toBe(null);
		for (const n of ALL) {
			expect(sayTool(n)).toBe(n);
			expect(sayCall(n, ' {x: 1}')).toBe(n + ' {x: 1}');
		}
		expect(takeProfileGap()).toBe(false);
	});
	for (const profile of /** @type {const} */ (['basic', 'compact'])) {
		it(profile + ': what a hint says for any tool names only listed tools', () => {
			const shown = LISTINGS[profile];
			expect(setCallerListing({ profile, tools: shown })).toEqual({ profile, tools: new Set(shown).size });
			const bad = [];
			for (const n of ALL) {
				for (const text of [sayTool(n), sayCall(n, ' {object: "a"}'), 'call ' + sayTool(n) + ' first']) {
					const hit = say(text, shown);
					if (hit.length) bad.push(n + ' -> ' + text + ' names ' + hit.join(', '));
				}
				if (shown.includes(n)) expect(sayCall(n, ' {a: 1}')).toBe(n + ' {a: 1}');
			}
			expect(bad).toEqual([]);
		});
	}
	it('basic: a listed tool stays (2.0 AGEN-13: status {users: true} needs no alternative), else the unlisted words and the gap is noted once', () => {
		setCallerListing({ profile: 'basic', tools: LISTINGS.basic });
		expect(sayTool('status')).toBe('status');
		expect(Object.keys(ALTERNATIVE)).toEqual([]);
		expect(takeProfileGap()).toBe(false);
		expect(sayCall('animate_parts', ' {object: "x"}')).toBe(UNLISTED_WORDS);
		expect(takeProfileGap()).toBe(true);
		expect(takeProfileGap()).toBe(false);
	});
	it('compact: a family member is said the listing\'s way, with its fields', () => {
		setCallerListing({ profile: 'compact', tools: LISTINGS.compact });
		expect(sayCall('set_material', ' {uuid: "u"}')).toBe("set_look {action: 'material'} {uuid: \"u\"}");
		expect(sayTool('list_scene')).toBe('list_scene');
	});
	it('a bad or full listing clears it', () => {
		setCallerListing({ profile: 'basic', tools: ['list_scene'] });
		expect(setCallerListing({ profile: 'full', tools: [] })).toEqual({ profile: 'full' });
		expect(setCallerListing('basic')).toEqual({ profile: 'full' });
		expect(callerListing()).toBe(null);
	});
	it('the copy of the package wording is in step', () => {
		expect(NOT_IN_PROFILE).toBe(PKG_NOT_IN_PROFILE);
		const pkg = readFileSync(new URL('../../tools/agent/src/toolProfile.js', import.meta.url), 'utf8');
		for (const [k, v] of Object.entries(ALTERNATIVE)) expect(pkg).toContain(k + ": '" + v + "'");
	});
});

describe('a real hint builder, per profile', () => {
	it('perf recordings: full verbatim, basic names nothing unlisted', () => {
		const full = /** @type {any} */ (matchRecording([], 'latest')).error;
		expect(full).toBe('no recordings yet: perf_recording {do: "start"} makes one');
		setCallerListing({ profile: 'basic', tools: LISTINGS.basic });
		const basic = /** @type {any} */ (matchRecording([], 'latest')).error;
		expect(say(basic, LISTINGS.basic)).toEqual([]);
		expect(basic).toContain(UNLISTED_WORDS);
	});
});

describe('agentCore: the answer says notInProfile once, only when a hint needed it', () => {
	/** @param {(a: any) => any} run */
	const core = (run) =>
		createAgentCore(
			/** @type {any} */ ({
				peerId: () => 'me',
				getTools: () => [],
				runTool: () => ({}),
				resolveName: (/** @type {string} */ n) => n,
				systemPrompt: () => '',
				summarize: () => ({}),
				beginBatch: () => {},
				endBatch: () => {},
				role: () => 'editor',
				host: () => 'h',
				openPeers: () => ['h'],
				waiting: () => false,
				onSceneChange: () => () => {},
				screenshot: async () => null,
				extraTools: { hinted: { schema: { description: 'x', parameters: { type: 'object', properties: {} } }, run } }
			})
		).agent;
	it('basic: unlisted name -> field; listed name -> no field; full -> byte-unchanged', async () => {
		const a = core(() => ({ error: 'see ' + sayTool('screenshot') }));
		expect(await a.exec('hinted', {})).toEqual({ error: 'see screenshot' });
		setCallerListing({ profile: 'basic', tools: LISTINGS.basic });
		expect(await a.exec('hinted', {})).toEqual({ error: 'see ' + UNLISTED_WORDS, notInProfile: NOT_IN_PROFILE });
		const b = core(() => ({ error: 'see ' + sayTool('list_scene') }));
		expect(await b.exec('hinted', {})).toEqual({ error: 'see list_scene' });
	});
});

// THE RATCHET. A hint is a string literal on a line that builds an answer (error / note / hint / fix / warning /
// why / reason / problem, a push into such a list, a returned sentence). Counted: those literals that still write
// an underscored tool name themselves. Converting one lowers the count; a new one raises it and fails. Lower
// RATCHET when you convert more.
// 1.96 int: 235 -> 238 = hint lines from 1.96 PRs written before #943 landed (lookTools edit_mesh seams, meshWordsCore,
// buildCore); a follow-up converts them and lowers this again
const RATCHET = 238;
const HINT_LINE = /\b(error|note|hint|fix|warning|warnings|why|reason|problem|problems|errors|say)\b\s*[:.(]|\breturn '|\bfail\(/;
const NOT_HINT = /description|^\s*(\*|\/\/)|\bcase '|\bname: '/;
it('ratchet: hint literals in src/lib/ai and src/lib/agent that write a tool name instead of saying it', () => {
	const names = ALL.filter((n) => n.includes('_'));
	const rx = new RegExp("'[^'\\n]*(?<![A-Za-z0-9_])(" + names.join('|') + ")(?![A-Za-z0-9_])[^'\\n]*'", 'g');
	let count = 0;
	for (const dir of ['src/lib/ai', 'src/lib/agent']) {
		const abs = new URL('../../' + dir + '/', import.meta.url);
		for (const f of readdirSync(abs)) {
			if (!f.endsWith('.js') || f.includes('.test.')) continue;
			for (const line of readFileSync(new URL(f, abs), 'utf8').split('\n')) {
				if (!HINT_LINE.test(line) || NOT_HINT.test(line)) continue;
				count += (line.match(rx) ?? []).length;
			}
		}
	}
	console.log('ratchet count', count);
	expect(count).toBeLessThanOrEqual(RATCHET);
});
