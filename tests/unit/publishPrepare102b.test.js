// 102b-publish (AI tier "prepare only, the person presses", claude:9 1 Dec; canonical cloud #563): an app may run the
// publish check and type into the Publish form through `show {action: 'publish'}`; it may never publish, update or
// unpublish. Driven through the person-tool dispatcher the connector and the agent package call.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { get } from 'svelte/store';
import fs from 'node:fs';
import path from 'node:path';

const C = vi.hoisted(() => ({ checks: /** @type {any[]} */ ([]) }));
vi.mock('../../src/lib/export/publishCheckData.js', () => ({
	PUBLISH_CHECK_NOTE: 'note',
	publishCheckData: async (/** @type {any} */ opts) => {
		C.checks.push(opts);
		return { target: 'publish', summary: { error: 0, warn: 1, info: 0, blocking: 0 }, problems: [{ id: 'scene-no-spawn', severity: 'warn', title: 'No spawn point' }], fixes: [], note: 'note' };
	}
}));

const { runPersonTool, PERSON_AI_TOOLS } = await import('../../src/lib/ai/personTools.js');
const { personToolReads } = await import('../../src/lib/ai/personToolNames.js');
const S = await import('../../src/lib/export/exportStores.js');
const { isLocked } = await import('../../src/stores/sceneStore');
const { rolesInfo } = await import('../../src/lib/cloudHooks');
const { deniedPanel } = await import('../../src/lib/ai/showCore.js');
const { playToolResetForTest } = await import('../../src/lib/ai/showTool.js');

const show = (/** @type {any} */ args, by = 'Claude') => runPersonTool('show', { action: 'publish', ...args }, { by });
/** a plugin's Publish tab (the mount fn) and nothing pressed in it */
const mount = vi.fn(() => () => {});

beforeEach(() => {
	C.checks.length = 0;
	S.publishSlot.set(mount);
	S.publishDraft.set(null);
	S.publishExportOpen.set(false);
	S.publishExportTab.set('export');
	isLocked.set(null);
	rolesInfo.set(null);
	playToolResetForTest?.();
});

describe('102b cleanPublishDraft', () => {
	it('keeps only title, summary and tags, cleaned to the form limits', () => {
		const d = S.cleanPublishDraft({ title: '  A\u0000 title\nwith lines  ' + 'x'.repeat(200), summary: 'Two\nlines', tags: ['Physics!', 'physics', 'Marble Run', '', 'a', 'b', 'c', 'd'], visibility: 'unlisted', license: 'CC0-1.0' });
		expect(Object.keys(d)).toEqual(['title', 'summary', 'tags']);
		expect(d.title?.startsWith('A title with lines')).toBe(true);
		expect(d.title?.length).toBe(80);
		expect(d.summary).toBe('Two\nlines');
		expect(d.tags).toEqual(['physics', 'marble-run', 'a', 'b', 'c', 'd']);
		expect(S.cleanPublishDraft({})).toEqual({});
		expect(S.cleanPublishDraft({ tags: 'one, Two' }).tags).toEqual(['one', 'two']);
	});
});

describe('102b show {action: publish}', () => {
	it('state check reads the publish check: no question, nothing opens, a read for a read-scoped connector', async () => {
		expect(personToolReads('show', { action: 'publish', state: 'check' })).toBe(true);
		expect(personToolReads('show', { action: 'publish' })).toBe(false);
		const r = /** @type {any} */ (await show({ state: 'check', bundle: true }));
		expect(r.check.problems[0].id).toBe('scene-no-spawn');
		expect(C.checks).toEqual([{ bundle: true }]);
		expect(r.note).toMatch(/cannot do either/);
		expect(get(S.publishExportOpen)).toBe(false);
		expect(get(S.publishDraft)).toBeNull();
	});

	it('fills the form text and opens the Publish tab; the press stays the person\'s; back puts it all back', async () => {
		const r = /** @type {any} */ (await show({ title: 'Marble run', summary: 'Roll the marble.', tags: ['Physics'], visibility: 'unlisted', license: 'CC0-1.0', publish: true }));
		expect(r.error).toBeUndefined();
		expect(r.opened).toBe(true);
		expect(r.filled).toEqual(['title', 'summary', 'tags']);
		expect(r.ignored).toEqual(['visibility', 'license', 'publish']);
		expect(r.check.summary.blocking).toBe(0);
		expect(r.note).toMatch(/Publishing and Unpublishing are the person's presses/);
		const d = /** @type {any} */ (get(S.publishDraft));
		expect(d).toMatchObject({ title: 'Marble run', summary: 'Roll the marble.', tags: ['physics'], by: 'Claude' });
		expect(Object.keys(d).sort()).toEqual(['at', 'by', 'summary', 'tags', 'title']);
		expect(get(S.publishExportOpen)).toBe(true);
		expect(get(S.publishExportTab)).toBe('publish');
		// the Publish tab body is the plugin's: core never calls into it, so nothing here can press its button
		expect(mount).not.toHaveBeenCalled();
		const b = /** @type {any} */ (await runPersonTool('show', { action: 'back' }, { by: 'Claude' }));
		expect(b.back).toBe(true);
		expect(get(S.publishExportOpen)).toBe(false);
		expect(get(S.publishDraft)).toBeNull();
	});

	it('refused with no publishing (the OSS app), while playing and for a viewer; nothing filled', async () => {
		S.publishSlot.set(null);
		expect(/** @type {any} */ (await show({ title: 'x' })).noPublish).toBe(true);
		S.publishSlot.set(mount);
		isLocked.set(/** @type {any} */ (true));
		expect(/** @type {any} */ (await show({ title: 'x' })).playing).toBe(true);
		isLocked.set(null);
		rolesInfo.set(/** @type {any} */ ({ myId: 'me', myRole: 'viewer', amAdmin: false, order: [], roleOf: () => 'viewer', setRole: () => {} }));
		expect(/** @type {any} */ (await show({ title: 'x' })).role).toBe('viewer');
		expect(get(S.publishDraft)).toBeNull();
		expect(get(S.publishExportOpen)).toBe(false);
	});

	it('the generic panel open of Publish / Export stays on the deny-list', () => {
		expect(deniedPanel('Publish')).toBe(true);
		expect(deniedPanel('Publish / Export')).toBe(true);
	});
});

/** a call of anything that would publish, update or unpublish (a regex alternation like `|publish(` is not a call) */
const PUBLISH_CALL = /(?<![|\w$])(un|re)?publish(Scene|Now|Record|Toggle|Update)?\s*\(/gi;
/** @param {string} src */
const stripProse = (src) =>
	src
		.replace(/\/\*[\s\S]*?\*\//g, ' ')
		.replace(/(^|[^:\\])\/\/.*$/gm, '$1')
		.replace(/'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"|`(?:[^`\\]|\\.)*`/g, "''");

describe('102b: no AI path publishes or unpublishes', () => {
	it('the matcher catches a call and skips prose (positive control)', () => {
		const n = (/** @type {string} */ t) => [...stripProse(t).matchAll(PUBLISH_CALL)].length;
		expect(n('api.unpublish(id)')).toBe(1);
		expect(n('await republish(e)')).toBe(1);
		expect(n('x = publishToggle(a)')).toBe(1);
		expect(n('publish (later)')).toBe(1);
		expect(n('publishStatus(); publishCheckData()')).toBe(0);
		expect(n("// we publish (later)\nconst s = 'publish (it)';")).toBe(0);
		expect(n('/a|publish(ing)?/')).toBe(0);
	});
	it('no person tool or schema field is a publish, update or unpublish', () => {
		const names = PERSON_AI_TOOLS.map((t) => t.function.name);
		expect(names.filter((n) => /publish/i.test(n))).toEqual([]);
		const showSchema = /** @type {any} */ (PERSON_AI_TOOLS.find((t) => t.function.name === 'show')).function.parameters.properties;
		for (const k of ['visibility', 'license', 'licence', 'contest', 'publish', 'unpublish']) expect(k in showSchema).toBe(false);
	});
	it('no AI or agent source reaches a publish, update or unpublish seam (they live in the cloud plugin only)', () => {
		const roots = ['src/lib/ai', 'src/lib/agent'];
		const hits = [];
		for (const root of roots) {
			for (const f of fs.readdirSync(root)) {
				if (!/\.js$/.test(f)) continue;
				// code only: comments and string literals go first (the wording may say "publish" freely)
				const text = stripProse(fs.readFileSync(path.join(root, f), 'utf8'));
				for (const m of text.matchAll(PUBLISH_CALL)) hits.push(f + ': ' + m[0]);
				if (/publishSlot\)\s*\(|get\(\s*S\.publishSlot\s*\)\s*\(/.test(text)) hits.push(f + ': calls the Publish mount');
			}
		}
		expect(hits).toEqual([]);
	});
});
