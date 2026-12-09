// 2.0 EDIT-07: the ONE window table. Every list the app used to keep by hand is derived from it; this file pins
// the derived lists to the values they had as literals at v1.99.0 (a stored layout, a tab order and a docked flag
// hold these keys), and checks that every row is bound to an open state somewhere.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { WINDOWS, WINDOW_BY_KEY, PHONE_TABS, keysWith } from '../../src/lib/windows/windowTable.js';
import { AI_TEXT, AI_ORDER, aiPanels } from '../../src/lib/windows/windowAiText.js';
import { PANELS, BLOCKED, panelOf, blockedReason } from '../../src/lib/ai/panelsCore.js';

const src = (/** @type {string} */ f) => readFileSync(new URL('../../src/' + f, import.meta.url), 'utf8');

describe('window table (EDIT-07)', () => {
	it('keys are unique and every row has a title and an icon', () => {
		expect(new Set(WINDOWS.map((w) => w.key)).size).toBe(WINDOWS.length);
		for (const w of WINDOWS) expect(w.title && w.icon, w.key).toBeTruthy();
	});

	it('the dock lists keep their v1.99.0 values and order', () => {
		expect(keysWith((w) => w.dock === 'flow')).toEqual(['flow', 'flowcode', 'animation', 'uv', 'shader', 'hud', 'timeline']);
		expect(keysWith((w) => w.dock)).toEqual(['flow', 'flowcode', 'animation', 'uv', 'shader', 'hud', 'timeline', 'explorer', 'profiler', 'code']);
		expect(PHONE_TABS).toEqual(['properties', 'objects', 'notes', 'layouts', 'scene', 'stats', 'chat', 'assets']);
		expect(keysWith((w) => w.phone).sort()).toEqual([...PHONE_TABS].sort());
		expect(keysWith((w) => w.hosted)).toEqual(['objects', 'stats', 'chat', 'assets', 'preview', 'meshGen']);
		expect(keysWith((w) => w.toggle)).toEqual(['flow', 'animation', 'uv', 'shader', 'hud', 'timeline', 'explorer', 'profiler', 'code', 'objects']);
		expect(keysWith((w) => w.pop)).toEqual(['flow', 'animation', 'uv', 'shader', 'hud', 'timeline', 'explorer', 'profiler', 'code', 'inspector', 'debugger', 'chat']);
		expect(keysWith((w) => w.lazy)).toEqual(['animation', 'uv', 'shader', 'hud', 'timeline']);
	});

	it('the titles, icons and stored keys keep their v1.99.0 values', () => {
		const t = Object.fromEntries(WINDOWS.filter((w) => w.dock || w.phone || w.hosted || w.legacy).map((w) => [w.key, w.title]));
		expect(t).toEqual({ flow: 'Node editor', flowcode: 'Flow Code', animation: 'Animation', uv: 'UV editor', shader: 'Shader editor', hud: 'HUD editor', timeline: 'Timeline', explorer: 'Explorer', profiler: 'Profiler', code: 'Code', imageEditor: 'Image editor', properties: 'Properties', objects: 'Objects', notes: 'Notes', layouts: 'Layouts', scene: 'Configure Scene', stats: 'Statistics', chat: 'Chat', aiAssistant: 'AI assistant', assets: 'Free assets', preview: 'Preview', meshGen: 'Generate 3D' });
		const i = Object.fromEntries(WINDOWS.filter((w) => w.dock || w.phone || w.hosted || w.legacy).map((w) => [w.key, w.icon]));
		expect(i).toEqual({ flow: 'workflow', flowcode: 'code', animation: 'clapperboard', uv: 'grid-3x3', shader: 'sparkles', hud: 'app-window', timeline: 'video', explorer: 'folder-open', profiler: 'activity', code: 'code', imageEditor: 'image', properties: 'sliders-horizontal', objects: 'list', notes: 'sticky-note', layouts: 'panels-top-left', scene: 'sun', stats: 'gauge', chat: 'message-square', aiAssistant: 'sparkles', assets: 'package-open', preview: 'eye', meshGen: 'wand-sparkles' });
		expect(Object.fromEntries(keysWith((w) => w.toggle).map((k) => [k, [WINDOW_BY_KEY[k].toggle?.drag, WINDOW_BY_KEY[k].toggle?.ls]]))).toEqual({ flow: ['flowWin', 'flowDocked'], animation: ['animation', 'animationDocked'], uv: ['uv', 'uvDocked'], shader: ['shader', 'shaderDocked'], hud: ['hud', 'hudDocked'], timeline: ['timeline', 'timelineDocked'], explorer: ['explorerWin', 'explorerDocked'], profiler: ['profilerWin', 'profilerDocked'], code: ['codeWin', 'codeDocked'], objects: [null, 'objectListDocked'] });
		expect(Object.fromEntries(keysWith((w) => w.hosted).map((k) => [k, WINDOW_BY_KEY[k].hosted?.ls]))).toEqual({ objects: 'objectListDocked', stats: 'statsDocked', chat: 'chatDocked', assets: 'assetBrowserDocked', preview: 'previewDocked', meshGen: 'meshGenDocked' });
	});

	it('the 18 panel ids `show` had keep their id, key and order; the new ones follow', () => {
		const ids = PANELS.map((p) => p.id);
		expect(ids.slice(0, 18)).toEqual(AI_ORDER);
		expect(ids.slice(18)).toEqual(['notes', 'layouts', 'film', 'photo', 'layers', 'checkpoints', 'templates', 'modules', 'sessions', 'storage', 'publish']);
		expect(PANELS.find((p) => p.id === 'assistant')?.key).toBe('chat');
		expect(PANELS.find((p) => p.id === 'flow')?.title).toBe('Flow editor');
		expect(aiPanels().length).toBe(PANELS.length);
		// the words are kept beside the table (off the boot): one entry per AI id, none without a row
		expect(Object.keys(AI_TEXT).sort()).toEqual(WINDOWS.flatMap((w) => (w.ai ?? []).map((a) => a.id)).sort());
		for (const p of PANELS) expect(p.description, p.id).toBeTruthy();
		expect(src('lib/windows/windowTable.js')).not.toMatch(/description:|aliases:/);
	});

	it('the tiers: editing windows free; what sends out, replaces, installs or deletes is prepare-only; the rest unnamed', () => {
		const prepare = PANELS.filter((p) => p.tier === 'prepare').map((p) => p.id);
		expect(prepare).toEqual(['checkpoints', 'templates', 'modules', 'sessions', 'storage', 'publish']);
		for (const p of PANELS) expect(['free', 'prepare'], p.id).toContain(p.tier);
		// a prepare-only window is a dialog: show opens and closes it and has no other verb for it
		for (const p of PANELS.filter((x) => x.tier === 'prepare')) expect(p.via, p.id).toBe('dialog');
		// never named, whatever the row: each stays refused with its reason
		for (const name of ['Sign in', 'Account', 'Consent', 'Privacy', 'Connected apps', 'Connect AI', 'Generate 3D', 'Payment', 'Settings', 'Roles', 'Invite', 'Join requests', 'Connect', 'Report a bug', 'Share a moment']) {
			expect(panelOf(name), name).toBeNull();
			expect(blockedReason(name), name).toBeTruthy();
		}
		// no window of the table carries an AI entry for a refused surface
		const blockedIds = new Set(BLOCKED.map((b) => b.id));
		for (const p of PANELS) expect(blockedIds.has(p.id), p.id).toBe(false);
		expect(WINDOW_BY_KEY.meshGen.ai).toBeUndefined();
		expect(panelOf('export')).toBe('publish');
	});

	it('every row is bound to an open state: windowState, the pop-out registry, or the dialogs', () => {
		const state = src('lib/windows/windowState.js');
		const dialogs = src('lib/ai/panels.js');
		const bound = (/** @type {string} */ text, /** @type {string} */ key) => new RegExp('\\n\\t' + key + ': ').test(text);
		for (const w of WINDOWS) {
			if (w.toggle || w.hosted || (w.pop && w.key !== 'debugger')) expect(bound(state, w.key), 'windowState ' + w.key).toBe(true);
			for (const a of w.ai ?? []) if (a.via === 'dialog') expect(bound(dialogs, w.key), 'DIALOGS ' + w.key).toBe(true);
		}
		// the lazy dock windows: one loader each, in lazyPanels (the pop-out registry reuses them)
		const lazy = src('lib/lazyPanels.js');
		for (const k of keysWith((w) => w.lazy)) expect(bound(lazy, k), 'lazyPanels ' + k).toBe(true);
	});
});
