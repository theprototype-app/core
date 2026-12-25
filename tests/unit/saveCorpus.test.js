// @ts-nocheck — reads scene files as plain JSON
// 2.0 format door: THE SAVE CORPUS. Every scene file this repository holds, opened through the one
// door (format/open.js) and then upgraded as an apply does: the 42 built-in scenes as published with 1.96 (tests/fixtures/builtin-1.96,
// saved by app 1.2.0 to 1.75.0) and the scene fixtures other suites keep. For each file:
//   - it opens, and comes out in the newest shape (NEWEST_SHAPE below);
//   - nothing the file held is lost (every key, every graph node, every object row);
//   - upgrading again changes nothing: the same object, and after a trip through JSON the same bytes;
//   - the steps that ran and what they added equal the recorded row in tests/fixtures/saves/corpus.json.
// No browser, a few seconds. This is the gate for every later format step: a new step adds its
// invariant to NEWEST_SHAPE and re-records the table (UPDATE_SAVE_CORPUS=1 npx vitest run
// tests/unit/saveCorpus.test.js), and the diff of corpus.json shows exactly which files it touched.
import { describe, test, expect, beforeAll } from 'vitest';
import { readFileSync, readdirSync, writeFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { unzipSync, strFromU8 } from 'fflate';
import { openPayload, isSessionPayload } from '../../src/lib/format/open.js';
import { upgradePayload, payloadMinor, UPGRADE_STEPS, LIBRARY_TYPES, SESSION_FORMAT, SESSION_FORMAT_MINOR } from '../../src/lib/format/upgrades.js';
import { CORE_NODE_VERSIONS } from '../../src/lib/nodes/nodeVersions.js';
import { blockColliderHint } from '../../src/lib/format/sceneSteps.js';
import { ensureCodeNodes } from '../../src/lib/nodes/library/libraryState.js';

// CONV-01: step U08 converts once the library chunk is in, as an apply in the app waits for it
beforeAll(() => ensureCodeNodes());

const TESTS = fileURLToPath(new URL('..', import.meta.url));
const TABLE = join(TESTS, 'fixtures', 'saves', 'corpus.json');
const UPDATE = !!process.env.UPDATE_SAVE_CORPUS;
const APPLY = { apply: true };

/** every .tpscene under a folder, sorted @param {string} dir @returns {string[]} */
function sceneFiles(dir) {
	const out = [];
	for (const name of readdirSync(dir).sort()) {
		const full = join(dir, name);
		if (statSync(full).isDirectory()) out.push(...sceneFiles(full));
		else if (name.endsWith('.tpscene')) out.push(full);
	}
	return out;
}
const key = (file) => relative(TESTS, file).split(sep).join('/');
const BUILTIN = sceneFiles(join(TESTS, 'fixtures', 'builtin-1.96'));
const FIXTURES = [...sceneFiles(join(TESTS, 'fixtures')), ...sceneFiles(join(TESTS, 'e2e', 'fixtures'))].filter((f) => !BUILTIN.includes(f));
const FILES = [...BUILTIN, ...FIXTURES];

/** the file's session.json text @param {string} file */
const sessionText = (file) => strFromU8(unzipSync(readFileSync(file), { filter: (f) => f.name === 'session.json' })['session.json']);
const graphNodes = (p) => Object.values(p.graphs && typeof p.graphs === 'object' ? p.graphs : {}).reduce((n, g) => n + (g?.nodes?.length ?? 0), 0);
/** every node of every object row (children included) */
const objectNodes = (p) => {
	const out = [];
	const walk = (node) => node && typeof node === 'object' && (out.push(node), (node.children ?? []).forEach(walk));
	p.objects.forEach((row) => walk(row?.object));
	return out;
};
const mainLinks = (p) => (p.graphs?.scene?.nodes ?? []).filter((n) => n?.data?.main).map((n) => n.id);

/**
 * What "the newest shape" means, one row per rule. A later step appends its rule here.
 * @type {[string, (p: any) => boolean][]}
 */
const NEWEST_SHAPE = [
	['it is a scene payload', (p) => isSessionPayload(p)],
	['format is one this build reads', (p) => (Number(p.format) || 0) <= SESSION_FORMAT],
	['formatMinor is not above what this build writes', (p) => payloadMinor(p) <= SESSION_FORMAT_MINOR],
	['no shared geometry table is left (every mesh holds its own data)', (p) => !('sharedGeometries' in p) && !p.objects.some((el) => el?.geometries?.some?.((g) => 'sharedGeometry' in (g ?? {})))],
	['no shared picture table is left (every image holds its own)', (p) => !('sharedPictures' in p) && !p.objects.some((el) => el?.images?.some?.((i) => 'sharedPicture' in (i ?? {})))],
	['graphs, when there, is a map of {nodes, edges}', (p) => p.graphs == null || Object.values(p.graphs).every((g) => Array.isArray(g?.nodes ?? []) && Array.isArray(g?.edges ?? []))],
	[
		'U02: a scene with modules or object graphs has its links on the Main graph',
		(p) => {
			const objectGraphs = Object.keys(p.graphs ?? {}).filter((k) => k !== 'scene' && (p.graphs[k]?.nodes?.length ?? 0) > 0);
			if (!(p.modules?.length || objectGraphs.length)) return true;
			const main = p.graphs?.scene?.nodes ?? [];
			return (
				main.some((n) => n?.data?.main) ||
				(objectGraphs.every((k) => main.some((n) => n?.type === 'objectflow' && n?.data?.flowUuid === k)) &&
					p.modules.every((m) => main.some((n) => n?.type === 'coderef' && n?.data?.module === (typeof m === 'string' ? m : m?.id))))
			);
		}
	],
	[
		'U07: every core node is at the version of its definition, and says what a node from before a key only implied',
		(p) => {
			const KEYS = { onimpact: 'direction', onenter: 'who', onexit: 'who', objectselector: 'pick', proximity: 'to', switcher: 'index' };
			const lists = [...Object.values(p.graphs ?? {}).map((g) => g?.nodes ?? []), p.nodes ?? []];
			return lists.every((nodes) =>
				nodes.every((n) => {
					const chain = CORE_NODE_VERSIONS[n?.type];
					return !chain || ((n.v ?? 1) >= chain.v && n.data?.[KEYS[n.type]] !== undefined);
				})
			);
		}
	],
	['U03: no spot light keeps an aim point', (p) => !objectNodes(p).some((n) => n.type === 'SpotLight' && Array.isArray(n.userData?.spotTarget))],
	[
		'U04: every animation is a clip set whose tracks hold keys',
		(p) => Object.values(p.animations ?? {}).every((set) => !set || (set.clips && Object.values(set.clips).every((clip) => (clip?.tracks ?? []).every((t) => Array.isArray(t.keys)))))
	],
	['U05: the file says whether the default walker is on', (p) => typeof p.physics?.play?.walker === 'boolean'],
	['U06: no collider is left to an object\'s name', (p) => payloadMinor(p) >= 7 || objectNodes(p).every((n) => blockColliderHint(n) === null)],
	[
		'U08: no graph node of the six library types is left, and each instance has its module in nodeLibrary',
		(p) => {
			const nodes = Object.values(p.graphs ?? {}).flatMap((g) => g?.nodes ?? []);
			return !nodes.some((n) => LIBRARY_TYPES.includes(n?.type)) && nodes.every((n) => !n?.data?.use || p.nodeLibrary?.[n.data.use]?.hash === n.data.hash);
		}
	],
	[
		'U09: no saved definitions are left, and no custom node that had one',
		(p) => !('nodeDefs' in p)
	]
];

/** @type {Record<string, any>} */
const recorded = UPDATE ? {} : JSON.parse(readFileSync(TABLE, 'utf8')).files;
/** @type {Record<string, any>} */
const seen = {};

describe('the save corpus', () => {
	test('the corpus is whole: 42 built-in scenes and the fixtures', () => {
		expect(BUILTIN.length).toBe(42);
		expect(FIXTURES.length).toBeGreaterThanOrEqual(13);
	});

	test.each(FILES.map((f) => [key(f), f]))('%s', (name, file) => {
		const text = sessionText(file);
		const raw = JSON.parse(text);
		// read (the door), then opened as the scene (the apply runs every step)
		const read = openPayload(text);
		expect(JSON.stringify(upgradePayload(read)) === JSON.stringify(read), name + ': a second door pass changes nothing').toBe(true);
		const opened = upgradePayload(read, APPLY);

		for (const [rule, holds] of NEWEST_SHAPE) expect(holds(opened), name + ': ' + rule).toBe(true);

		// nothing is lost: every top-level key the file had is still there (the shared table and, since U09, the saved
		// custom node definitions are the keys the door spends), every object row, every graph node
		for (const k of Object.keys(raw)) if (k !== 'sharedGeometries' && k !== 'sharedPictures' && k !== 'nodeDefs') expect(k in opened, name + ': key ' + k).toBe(true);
		expect(opened.objects.length).toBe(raw.objects.length);
		const added = mainLinks(opened).filter((id) => !mainLinks(raw).includes(id));
		const rawNodes = raw.graphs && typeof raw.graphs === 'object' ? graphNodes(raw) : (raw.nodes?.length ?? 0);
		expect(graphNodes(opened)).toBe((opened.graphs ? rawNodes : 0) + added.length);
		expect([opened.format, opened.formatMinor, opened.appVersion]).toEqual([raw.format, raw.formatMinor, raw.appVersion]);

		// which steps changed this file (on a fresh parse, so the recorded list is the registry's own)
		const ran = [];
		upgradePayload(JSON.parse(text), { ran, apply: true });

		// twice = once
		expect(upgradePayload(opened, APPLY), name + ': a second upgrade runs no step').toBe(opened);
		const bytes = JSON.stringify(opened);
		const again = [];
		expect(JSON.stringify(upgradePayload(JSON.parse(bytes), { ran: again, apply: true })) === bytes, name + ': byte-equal after a second upgrade').toBe(true);
		expect(again).toEqual([]);
		expect(JSON.stringify(upgradePayload(openPayload(bytes), APPLY)) === bytes, name + ': byte-equal through the door again').toBe(true);

		const row = { app: raw.appVersion ?? null, minor: payloadMinor(raw), objects: raw.objects.length, nodes: rawNodes, ran, added };
		seen[name] = row;
		if (!UPDATE) expect(row, name + ': differs from tests/fixtures/saves/corpus.json (re-record with UPDATE_SAVE_CORPUS=1 when a new step means it)').toEqual(recorded[name]);
	});

	test('the recorded table lists exactly these files, and every step it names is in the registry', () => {
		if (UPDATE) {
			writeFileSync(TABLE, JSON.stringify({ about: 'What each corpus file is and what the upgrade steps did to it. Written by tests/unit/saveCorpus.test.js (UPDATE_SAVE_CORPUS=1); never edited by hand.', files: seen }, null, '\t') + '\n');
			return;
		}
		expect(Object.keys(recorded).sort()).toEqual(FILES.map(key).sort());
		const ids = new Set(UPGRADE_STEPS.map((s) => s.id));
		for (const row of Object.values(recorded)) for (const id of row.ran) expect(ids.has(id)).toBe(true);
	});

	test('the corpus exercises every step of the registry', () => {
		const table = UPDATE ? seen : recorded;
		for (const step of UPGRADE_STEPS) expect(Object.values(table).some((row) => row.ran.includes(step.id)), step.id + ' ran on no corpus file: add a fixture').toBe(true);
	});
});
