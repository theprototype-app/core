// @ts-nocheck — the look tools' test setup (the checkJs rule for test fixtures)
// Roadmap 107b R1 (lane 107b-perf) — set_quality gains low, hold (keep the level Quality is at now: the chip's hold) and
// full (Keep full quality: no automatic lowering for this page session: the notice's button). Each behind the same
// Allow / Keep card on the person's own screen; restore undoes the hold and the keep-full too. No Settings page opened.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { get } from 'svelte/store';

const agentPage = vi.hoisted(() => ({ on: false }));
vi.mock('$lib/agent/agentMode.js', () => ({ agentRequested: () => agentPage.on }));
vi.mock('../../src/lib/agent/agentMode.js', () => ({ agentRequested: () => agentPage.on }));
vi.mock('$lib/geometries.svelte', async () => (await import('./helpers/geometriesStub.js')).geometriesStub());
vi.mock('$lib/objectActions', () => ({ moveObjectToGroup: () => {}, selectionTintOriginals: () => null }));

const { toastStore } = await import('../../src/stores/appStore');
const { lookTool } = await import('../../src/lib/ai/lookTools.js');
const q = await import('../../src/lib/qualityGovernor');
const textOf = (/** @type {any} */ t) => (typeof t === 'string' ? t : t?.text ?? '');

beforeEach(async () => {
	agentPage.on = false;
	toastStore.set([]);
	q.qualityPreset.set('auto');
	q.unpinQuality();
	q.endKeepFullQuality();
	await lookTool('set_quality', { level: 'restore' }).catch(() => {});
});

describe('107b R1: set_quality low / hold / full', () => {
	// 110 (110-settings-ask): before, every level put its own Allow / Keep card up on every call. Now quality is one of
	// this device's preferences: each level asks THE ONE preferences question (Always / This time / No) until the person
	// has answered it for this app, and nothing changes before.
	it('every level asks the one preferences question on the person\'s own screen first, nothing changes before', async () => {
		for (const level of ['low', 'hold', 'full']) {
			toastStore.set([]);
			const r = await lookTool('set_quality', { level }, { by: 'Claude' });
			expect(r.needsConfirm, level).toBe(true);
			const card = get(toastStore).find((t) => /^Let Claude change this device's preferences /.test(textOf(t)));
			expect(card?.actions.map((a) => a.label)).toEqual(['Always', 'This time', 'No']);
		}
		expect(get(q.qualityPreset)).toBe('auto');
		expect(get(q.qualityState).pinned).toBe(false);
		expect(q.keepingFullQuality()).toBe(false);
	});

	it('110: one answer covers the app (the next level asks nothing); another app is asked again; a No stays a No', async () => {
		toastStore.set([]);
		const by = { by: 'Gemini' };
		const asked = await lookTool('set_quality', { level: 'low' }, by);
		expect(asked.needsConfirm).toBe(true);
		get(toastStore).find((t) => /^Let Gemini change /.test(textOf(t))).actions.find((a) => a.label === 'This time').action();
		const done = await lookTool('set_quality', { confirmId: asked.confirmId, wait: 1 }, by);
		expect(done.updated).toEqual([{ quality: 'low', ok: true }]);
		expect(get(q.qualityPreset)).toBe('low');
		toastStore.set([]);
		const next = await lookTool('set_quality', { level: 'medium' }, by);
		expect(next.needsConfirm).toBeUndefined();
		expect(get(q.qualityPreset)).toBe('medium');
		expect(get(toastStore).some((t) => /^Let Gemini change /.test(textOf(t)))).toBe(false);
		// another app holds no answer
		const other = await lookTool('set_quality', { level: 'low' }, { by: 'Mistral' });
		expect(other.needsConfirm).toBe(true);
		expect(get(q.qualityPreset)).toBe('medium');
		get(toastStore).find((t) => /^Let Mistral change /.test(textOf(t))).actions.find((a) => a.label === 'No').action();
		const no = await lookTool('set_quality', { confirmId: other.confirmId, wait: 1 }, { by: 'Mistral' });
		expect(no.cancelled).toBe(true);
		const again = await lookTool('set_quality', { level: 'low' }, { by: 'Mistral' });
		expect(again).toMatchObject({ refused: true, denied: true });
		expect(get(q.qualityPreset)).toBe('medium');
	});

	it('low sets the preset; restore puts it back', async () => {
		agentPage.on = true;
		const r = await lookTool('set_quality', { level: 'low' });
		expect(r.updated).toEqual([{ quality: 'low', ok: true }]);
		expect(get(q.qualityPreset)).toBe('low');
		expect((await lookTool('set_quality', { level: 'restore' })).restored).toBe(true);
		expect(get(q.qualityPreset)).toBe('auto');
	});

	it('hold pins the level Quality is at now (the chip); restore releases the hold without changing the level', async () => {
		agentPage.on = true;
		const r = await lookTool('set_quality', { level: 'hold' });
		expect(r).toMatchObject({ held: true });
		expect(get(q.qualityState).pinned).toBe(true);
		expect((await lookTool('set_quality', { level: 'hold' })).unchanged).toBe(true);
		const level = get(q.qualityState).level;
		await lookTool('set_quality', { level: 'restore' });
		expect(get(q.qualityState).pinned).toBe(false);
		expect(get(q.qualityState).level).toBe(level);
	});

	it('full = Keep full quality for this page session; its Undo ends it', async () => {
		agentPage.on = true;
		const r = await lookTool('set_quality', { level: 'full' });
		expect(r).toMatchObject({ keptFull: true, level: 0 });
		expect(q.keepingFullQuality()).toBe(true);
		const undo = get(toastStore).find((t) => /Full quality kept on this device/.test(textOf(t)));
		undo.actions.find((a) => a.label === 'Undo').action();
		expect(q.keepingFullQuality()).toBe(false);
		// the preset (a saved preference) is untouched by hold / full
		expect(get(q.qualityPreset)).toBe('auto');
	});

	it('an unknown level lists the seven', async () => {
		const r = await lookTool('set_quality', { level: 'ultra' });
		expect(r.error).toMatch(/high, medium, low, auto, hold, full, restore/);
	});
});
