import { describe, it, expect } from 'vitest';
import { simRefusal, SIM_ACTIONS } from '../../src/lib/agent/hostRelay.js';

// 55 (41's physics research): an agent's control_simulation runs on the host; the host decides.
describe('simRefusal (the host verdict on an agent sim request)', () => {
	it('runs an agent editor request for every action', () => {
		for (const action of SIM_ACTIONS) expect(simRefusal({ agent: true, role: 'editor', action })).toBeNull();
		expect(simRefusal({ agent: true, role: null, action: 'start' })).toBeNull();
	});
	it('refuses a person (they run the sim themselves), a viewer, and an unknown action', () => {
		expect(simRefusal({ agent: false, role: 'editor', action: 'start' })).toMatch(/AI agent/);
		expect(simRefusal({ agent: true, role: 'viewer', action: 'start' })).toMatch(/view-only/);
		expect(simRefusal({ agent: true, role: 'editor', action: 'explode' })).toMatch(/unknown action/);
	});
});

describe('NET-19: one host relay module', () => {
	it('a request with no link to the host resolves the ONE refusal, as the tool\'s own {error}', async () => {
		const { requestHostSim, requestHostMesh } = await import('../../src/lib/agent/hostRelay.js');
		expect(await requestHostSim('nobody', 'start')).toEqual({ error: 'the host is not connected' });
		expect(await requestHostMesh('nobody', { prompt: 'a chair' })).toEqual({ ok: false, error: 'the host is not connected' });
	});

	it('one entry, one pending table: the two former modules are gone', async () => {
		const fs = await import('node:fs');
		const m = await import('../../src/lib/agent/hostRelay.js');
		expect(typeof m.handleHostRelay).toBe('function');
		// an answer nobody waits for is dropped, whichever half it names; the entry never throws
		await m.handleHostRelay('x', { type: 'agentsimack', id: 'none', ok: true });
		await m.handleHostRelay('x', { type: 'meshgenack', id: 'none', ok: true });
		const src = fs.readFileSync(new URL('../../src/lib/agent/hostRelay.js', import.meta.url), 'utf8');
		expect(src.match(/^const pending = createAsks\(\);$/gm)?.length).toBe(1);
		expect(fs.existsSync(new URL('../../src/lib/agent/simRelay.js', import.meta.url))).toBe(false);
		expect(fs.existsSync(new URL('../../src/lib/agent/meshRelay.js', import.meta.url))).toBe(false);
	});
});
