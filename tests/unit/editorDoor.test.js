// boot-room-3 — the window code and the tool registry are the editor's own: /play's start must not reach them, and every
// key and menu row that calls them must still get them, in the same moment (no import() on a key press).
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readFileSync, existsSync, statSync } from 'node:fs';
import { resolve, dirname } from 'node:path';

const calls = vi.hoisted(() => /** @type {any[]} */ ([]));
const ai = vi.hoisted(() => ({ missing: true, ready: false }));
vi.mock('../../src/lib/panelToggles', () => ({
	togglePanel: (/** @type {string} */ k) => calls.push('panel:' + k),
	toggleDock: () => calls.push('dock'),
	toggleHostedWindow: () => {},
	revealHostedWindow: () => {}
}));
vi.mock('../../src/lib/chat/chatWindow.js', () => ({ toggleChatTab: (/** @type {string} */ t) => calls.push('chat:' + t), openChatTab: () => {} }));
vi.mock('../../src/lib/tools/toolLinks.js', () => ({ explainMissing: (/** @type {string} */ id) => (calls.push('missing:' + id), ai.missing), openToolRow: () => {} }));
vi.mock('../../src/lib/tools/toolStatus.js', () => ({ featureStatus: (/** @type {string} */ id) => ({ id, ready: ai.ready, message: 'says what is missing' }) }));

// the registry pulls files with runes in; their plain value is all that is needed here
vi.stubGlobal('$state', Object.assign((/** @type {any} */ v) => v, { raw: (/** @type {any} */ v) => v, snapshot: (/** @type {any} */ v) => v }));

vi.mock('../../src/lib/playMode', () => ({ requestPlay: () => {} })); // it needs SvelteKit's own modules
vi.mock('../../src/lib/playHere', () => ({ playHere: () => {} }));

const SRC = resolve(__dirname, '../../src');
/** the file an import names, or null for a package @param {string} from @param {string} spec */
function fileOf(from, spec) {
	const s = spec.replace(/\?.*$/, '');
	const base = s.startsWith('$lib') ? resolve(SRC, 'lib' + s.slice(4)) : s.startsWith('.') ? resolve(dirname(from), s) : null;
	if (!base) return null;
	return [base, base + '.js', base + '.svelte.js', base + '/index.js'].find((f) => existsSync(f) && statSync(f).isFile()) ?? null;
}
/** every src file a page's static imports reach @param {string} entry */
function reach(entry) {
	const seen = new Set();
	const todo = [resolve(SRC, entry)];
	while (todo.length) {
		const f = /** @type {string} */ (todo.pop());
		if (seen.has(f)) continue;
		seen.add(f);
		if (!/\.(js|svelte)$/.test(f)) continue;
		const text = readFileSync(f, 'utf8');
		for (const m of text.matchAll(/^[ \t]*(?:import|export)\s+(?:[\w*${}\s,]+?\s+from\s+)?['"]([^'"]+)['"]/gm)) {
			const to = fileOf(f, m[1]);
			if (to) todo.push(to);
		}
	}
	return new Set([...seen].map((f) => f.slice(SRC.length + 1)));
}
const EDITOR_ONLY = ['lib/editorDoorParts.js', 'lib/panelToggles.js', 'lib/dragWindow.js', 'lib/windowTabs.js', 'lib/dockHost.js', 'lib/chat/chatWindow.js', 'lib/tools/toolLinks.js', 'lib/tools/builtinTools.js', 'lib/ai/providers.js'];

describe('editorDoor: what a page starts with', () => {
	it('/play reaches the leaf, never the editor code behind it', () => {
		const play = reach('PlayApp.svelte');
		expect(play.size).toBeGreaterThan(300); // the walk really walked
		expect(play.has('lib/shortcuts.js')).toBe(true);
		expect(play.has('lib/editorDoor.js')).toBe(true);
		expect(EDITOR_ONLY.filter((f) => play.has(f))).toEqual([]);
	});
	it('addObjects, which /play loads as it starts, does not reach it either', () => {
		const add = reach('lib/addObjects.js');
		expect(add.has('lib/editorDoor.js')).toBe(true);
		expect(EDITOR_ONLY.filter((f) => add.has(f))).toEqual([]);
	});
	it('the editor starts with all of it', () => {
		const editor = reach('App.svelte');
		expect(EDITOR_ONLY.filter((f) => !editor.has(f))).toEqual([]);
	});
});

describe('editorDoor: every caller still gets it', () => {
	beforeEach(() => {
		calls.length = 0;
		ai.missing = true;
		ai.ready = false;
		vi.resetModules();
	});
	it('an empty door says so instead of doing nothing', async () => {
		const { editorDoor } = await import('../../src/lib/editorDoor.js');
		expect(() => editorDoor()).toThrow(/editor only/);
	});
	it('each panel key calls its function before the key press returns', async () => {
		await import('../../src/lib/editorDoorParts.js');
		const { shortcuts } = await import('../../src/lib/shortcuts.js');
		const WANT = {
			'panels.object-list': 'panel:objects',
			'panels.node-editor': 'panel:flow',
			'panels.dock': 'dock',
			'panels.explorer': 'panel:explorer',
			'panels.animation': 'panel:animation',
			'panels.uv-editor': 'panel:uv',
			'panels.shader-editor': 'panel:shader',
			'panels.hud-editor': 'panel:hud',
			'panels.timeline': 'panel:timeline',
			'panels.chat': 'chat:session'
		};
		for (const [id, want] of Object.entries(WANT)) {
			calls.length = 0;
			const row = shortcuts.find((s) => s.id === id);
			expect(row?.action, id).toBeTypeOf('function');
			/** @type {any} */ (row).action();
			expect(calls, id).toEqual([want]);
		}
	});
	it('the quick AI prompt key explains what is missing, and opens when nothing is', async () => {
		await import('../../src/lib/editorDoorParts.js');
		const { shortcuts } = await import('../../src/lib/shortcuts.js');
		const { aiPromptBarOpen } = await import('../../src/stores/appStore.js');
		const { get } = await import('svelte/store');
		const press = () => /** @type {any} */ (shortcuts.find((s) => s.id === 'panels.ai-prompt')).action();
		press();
		expect(calls).toEqual(['missing:assistant']);
		expect(get(aiPromptBarOpen)).toBe(false);
		ai.missing = false;
		press();
		expect(get(aiPromptBarOpen)).toBe(true);
	});
	it("the Add menu's Generate row follows the tool registry", async () => {
		await import('../../src/lib/editorDoorParts.js');
		const { buildAddChildren } = await import('../../src/lib/addObjects.js');
		const row = () => /** @type {any} */ (buildAddChildren(/** @type {any} */ (() => null)).at(-1));
		expect(row().label).toBe('Generate 3D model… (set up)');
		expect(row().tooltip).toBe('says what is missing');
		row().action();
		expect(calls).toEqual(['missing:generateMesh']);
		ai.ready = true;
		expect(row().label).toBe('Generate 3D model…');
	});
});
