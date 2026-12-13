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
const G = await import('../../src/lib/ai/showGrants.js');

/** the listed show shape: the action's fields in its own object, confirmId and wait beside it */
const shaped = (/** @type {string} */ action, /** @type {any} */ { confirmId, wait, ...fields } = {}) => ({ action, [action]: fields, confirmId, wait });
const show = (/** @type {any} */ args, by = 'Claude') => runPersonTool('show', shaped('publish', args), { by });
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
	G.sessionAnswers.clear();
	G.setAlways('panel', false, 'Claude');
	// 102b-publish-2: the fill rides the panel kind's ask-once; most rows here run as an app the person allowed
	G.allowForSession('panel', 'Claude');
	S.publishPressHold.set(0);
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

describe('102b-publish-2 cleanPublishDraft strips bidi and zero-width characters', () => {
	const INVISIBLE = ['\u200b', '\u200c', '\u200d', '\u200e', '\u200f', '\u202a', '\u202b', '\u202c', '\u202d', '\u202e', '\u2066', '\u2067', '\u2068', '\u2069'];
	it('every character the ruling names (U+202A-202E, U+2066-2069, U+200B-200F) is gone from title, summary and tags', () => {
		for (const c of INVISIBLE) {
			const d = S.cleanPublishDraft({ title: 'Mar' + c + 'ble', summary: 'Ro' + c + 'll\nit', tags: ['phy' + c + 'sics', c] });
			expect(d.title, 'U+' + c.codePointAt(0)?.toString(16)).toBe('Marble');
			expect(d.summary).toBe('Roll\nit');
			expect(d.tags).toEqual(['physics']);
		}
	});
	it('an override that would flip how a title reads is dropped, not turned into a space', () => {
		const d = S.cleanPublishDraft({ title: 'Free \u202Eemag\u202C game', summary: '\u2067hidden\u2069 text\u200B' });
		expect(d.title).toBe('Free emag game');
		expect(d.summary).toBe('hidden text');
		expect('a\u2060\ufeffb'.replace(S.INVISIBLE_RE, '')).toBe('ab');
	});
});

describe('102b-publish-2 no accidental press (publishGuard)', () => {
	const held = { held: true, appDraft: true };
	const free = { held: false, appDraft: false };
	it('while held, a button takes no click, pointer, Enter or Space, and loses the focus', () => {
		for (const type of ['click', 'pointerdown', 'mousedown']) expect(S.publishGuard({ type, tag: 'BUTTON', isButton: true }, held)).toBe('block');
		expect(S.publishGuard({ type: 'keydown', key: 'Enter', tag: 'BUTTON', isButton: true }, held)).toBe('block');
		expect(S.publishGuard({ type: 'keydown', key: ' ', tag: 'BUTTON', isButton: true }, held)).toBe('block');
		expect(S.publishGuard({ type: 'focusin', tag: 'BUTTON', isButton: true }, held)).toBe('refocus');
		expect(S.publishGuard({ type: 'click', tag: 'BUTTON', isButton: true }, free)).toBe('');
		expect(S.publishGuard({ type: 'focusin', tag: 'BUTTON', isButton: true }, { held: false, appDraft: true })).toBe('');
	});
	it('with an app draft, Enter in a one-line field never submits (bubble phase: the field\'s own Enter runs first); a textarea keeps its new line', () => {
		const ev = { type: 'keydown', key: 'Enter', tag: 'INPUT', inputType: 'text', isButton: false, bubble: true };
		expect(S.publishGuard(ev, { held: false, appDraft: true })).toBe('block');
		expect(S.publishGuard({ ...ev, bubble: false }, { held: false, appDraft: true })).toBe('');
		expect(S.publishGuard({ ...ev, tag: 'TEXTAREA' }, { held: true, appDraft: true })).toBe('');
		expect(S.publishGuard(ev, free)).toBe('');
		expect(S.PUBLISH_PRESS_HOLD_MS).toBe(1500);
	});
});

describe('102b-publish-2 first use asks (the panel kind)', () => {
	it('an app the person never allowed to open panels is asked before any Publish form opens; check is never asked', async () => {
		G.sessionAnswers.clear();
		const r = /** @type {any} */ (await show({ title: 'Marble run' }));
		expect(r.needsConfirm).toBe(true);
		expect(r.opened).toBeUndefined();
		expect(get(S.publishExportOpen)).toBe(false);
		expect(get(S.publishDraft)).toBeNull();
		const c = /** @type {any} */ (await show({ state: 'check' }));
		expect(c.needsConfirm).toBeUndefined();
		expect(c.check.problems[0].id).toBe('scene-no-spawn');
	});
	it('a fill that cannot happen now is refused before anyone is asked', async () => {
		G.sessionAnswers.clear();
		S.publishSlot.set(null);
		const r = /** @type {any} */ (await show({ title: 'x' }));
		expect(r.noPublish).toBe(true);
		expect(r.needsConfirm).toBeUndefined();
	});
	it('after a No, the fill is refused and says so', async () => {
		G.sessionAnswers.clear();
		G.sessionAnswers.set('panel\nClaude', 'no');
		const r = /** @type {any} */ (await show({ title: 'x' }));
		expect(r.needsConfirm).toBeUndefined();
		expect(get(S.publishExportOpen)).toBe(false);
	});
	it('an allowed fill stamps the draft and holds the presses for 1.5 s; back lets go', async () => {
		const t0 = Date.now();
		const r = /** @type {any} */ (await show({}));
		expect(r.opened).toBe(true);
		expect(r.filled).toEqual([]);
		expect(r.pressHoldMs).toBe(1500);
		expect(get(S.publishDraft)).toMatchObject({ by: 'Claude' });
		expect(get(S.publishPressHold)).toBeGreaterThanOrEqual(t0 + 1500);
		await runPersonTool('show', { action: 'back' }, { by: 'Claude' });
		expect(get(S.publishPressHold)).toBe(0);
	});
});

describe('102b show {action: publish}', () => {
	it('state check reads the publish check: no question, nothing opens, a read for a read-scoped connector', async () => {
		expect(personToolReads('show', { action: 'publish', publish: { state: 'check' } })).toBe(true);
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

	it('a panel open of Publish / Export is the SAME prepared path, never a second way in (2.0 EDIT-07)', () => {
		// the name is a prepare-only panel now; show {action: "panel"} hands its open to publishAction (the stamped draft,
		// the press hold, publishNotNow), and the only other open (Back putting a closed form back) holds the buttons too
		expect(deniedPanel('Publish')).toBe(false);
		const tool = fs.readFileSync('src/lib/ai/showTool.js', 'utf8');
		expect(tool).toMatch(/id === 'publish' && opening[\s\S]{0,260}publishNotNow\(\{\}, pctx\)[\s\S]{0,120}publishAction\(\{\}, pctx\)/);
		const panels = fs.readFileSync('src/lib/ai/panels.js', 'utf8');
		expect(panels).toMatch(/publish: async \(\) => \{[\s\S]{0,200}publishPressHold\.set\(Date\.now\(\) \+ m\.PUBLISH_PRESS_HOLD_MS\);\s*m\.openPublishExport\(\)/);
		expect(panels).toMatch(/if \(p\.tier !== 'prepare'\) return dlg\.open\(\);[\s\S]{0,80}holdPresses\(\);/); // #1080: the hold starts before the window is on screen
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
		// 2.0: show's top level holds one object per action; "publish" there is the prepare-only form, and neither level has a field that sends
		for (const k of ['visibility', 'license', 'licence', 'contest', 'unpublish']) expect(k in showSchema).toBe(false);
		for (const k of ['visibility', 'license', 'licence', 'contest', 'publish', 'unpublish']) expect(k in showSchema.publish.properties).toBe(false);
		expect(Object.keys(showSchema.publish.properties).sort()).toEqual(['bundle', 'state', 'summary', 'tags', 'title']);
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
