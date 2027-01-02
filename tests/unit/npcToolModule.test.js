// @ts-nocheck
// game_setup {npc}: the Navigation module is never started or installed by the call alone. A call that finds it not
// running goes through the official-module question (showTool.gateOfficialModule); the person's own menu path keeps
// its own dialog.
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';

const state = { action: null, listed: true, gate: [], ensure: 0, enable: 0, install: 0, objects: {} };
vi.mock('../../src/stores/sceneStore.js', async () => {
	const { writable } = await import('svelte/store');
	return { objectsGroup: writable({ getObjectByProperty: (_k, v) => state.objects[v] ?? null }) };
});
vi.mock('../../src/lib/agent/toolFamilies.js', () => ({ sayTool: (n) => n }));
vi.mock('../../src/lib/agent/catalog/index.js', () => ({ aiTool: (n) => ({ name: n }) }));
vi.mock('../../src/lib/npcEntry.js', () => ({
	NAV_MODULE_ID: 'navigation',
	enemyActionNow: () => state.action,
	enemyActionSoon: async () => state.action,
	ensureNavigationModule: async () => (state.ensure++, { error: 'must not be called' })
}));
vi.mock('../../src/lib/sessions', () => ({ enableRequired: async () => void state.enable++ }));
vi.mock('../../src/lib/moduleInstallJobs', () => ({ installModuleJob: async () => (state.install++, true) }));
vi.mock('../../src/lib/moduleIntegrity.js', () => ({ officialEntry: () => (state.listed ? { name: 'Navigation' } : null) }));
vi.mock('../../src/lib/ai/showTool.js', () => ({
	gateOfficialModule: async (id, args, by, run, o) => {
		state.gate.push({ id, by, owner: o?.owner, confirmId: args?.confirmId });
		return state.answer ? run(state.answer) : { needsConfirm: true, confirmId: 'q1' };
	}
}));

const { npcTool, NPC_NEEDS_MODULE } = await import('../../src/lib/ai/npcTools.js');
const good = { apply: async (uuid) => ({ npc: { uuid }, note: 'ok' }) };

beforeEach(() => Object.assign(state, { action: null, listed: true, gate: [], ensure: 0, enable: 0, install: 0, answer: null, objects: { u1: { userData: {} } } }));

describe('game_setup {npc} and the Navigation module', () => {
	it('module running: the recipe runs, nobody is asked', async () => {
		state.action = good;
		const r = await npcTool('set_npc', { object: 'u1' }, { by: 'Claude' });
		expect(r.updated).toEqual([{ uuid: 'u1', ok: true }]);
		expect(r.warnings).toBeUndefined();
		expect(state.gate).toEqual([]);
	});
	it('module not running: the person is asked through the official-module question; nothing is switched on or installed by the call', async () => {
		const r = await npcTool('set_npc', { object: 'u1' }, { by: 'Claude', owner: 'o1' });
		expect(r).toEqual({ needsConfirm: true, confirmId: 'q1' });
		expect(state.gate).toEqual([{ id: 'navigation', by: 'Claude', owner: 'o1', confirmId: undefined }]);
		expect([state.ensure, state.enable, state.install]).toEqual([0, 0, 0]);
	});
	it('the person said yes and the official copy loaded: the recipe runs and says what was loaded', async () => {
		state.answer = { loaded: true };
		state.action = null;
		const p = npcTool('set_npc', { object: 'u1', confirmId: 'q1' }, {});
		state.action = good;
		const r = await p;
		expect(r.updated?.[0]?.ok).toBe(true);
		expect(r.warnings?.[0]).toMatch(/^Loaded the Navigation module on this device/);
		expect(state.gate[0].by).toBe('The assistant');
	});
	it('No, a copy of the person\'s own, or a switched-off module left off: refused with the reason, nothing started', async () => {
		state.answer = { module: 'The person said no.' };
		const r = await npcTool('set_npc', { object: 'u1', confirmId: 'q1' }, {});
		expect(r).toEqual({ error: NPC_NEEDS_MODULE + ' The person said no.', refused: true });
		expect([state.ensure, state.enable, state.install]).toEqual([0, 0, 0]);
	});
	it('a build that does not list the module: a plain refusal, no question', async () => {
		state.listed = false;
		const r = await npcTool('set_npc', { object: 'u1' }, {});
		expect(r.refused).toBe(true);
		expect(r.error).toContain('The person can install it or turn it on in Modules.');
		expect(state.gate).toEqual([]);
	});
	it('the object gone by the time the person answered', async () => {
		state.answer = { loaded: true };
		state.action = good;
		const p = npcTool('set_npc', { object: 'u1', confirmId: 'q1' }, {});
		delete state.objects.u1;
		expect((await p).error).toMatch(/^object: no object u1/);
	});
	it('no tool of a connected AI reaches the person\'s own install path', () => {
		const read = (p) => readFileSync(new URL('../../src/lib/' + p, import.meta.url), 'utf8');
		expect(read('ai/npcTools.js')).not.toMatch(/ensureNavigationModule|enableRequired|installModuleJob/);
		expect(read('npcEntry.js')).not.toMatch(/ask: false|opts\.ask/);
		expect(read('ai/tools.js')).toMatch(/npcTool\(name, args, opts\)/);
	});
});
