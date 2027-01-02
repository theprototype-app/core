// 2.0.2: person tools keep their own name through the call repair
import { describe, it, expect, vi } from 'vitest';

// tools.js reaches geometries.svelte.js (runes need the svelte compiler): a stub is enough for the repair
vi.mock('../../src/lib/commandsHandler.svelte.js', () => ({}));
vi.mock('../../src/lib/geometries.svelte.js', () => ({}));
import { repairToolCall } from '../../src/lib/ai/tools.js';

describe('repairToolCall keeps person tools (202)', () => {
	it('show with select/set + uuids stays show', () => {
		const a = { action: 'select', mode: 'set', uuids: ['a', 'b'] };
		const r = repairToolCall('show', a);
		expect(r.name).toBe('show');
		expect(r.repaired).toBe(false);
		expect(r.args).toBe(a);
	});
	it('files with replace + uuids stays files', () => {
		const r = repairToolCall('files', { action: 'replace', uuids: ['a'] });
		expect(r.name).toBe('files');
		expect(r.repaired).toBe(false);
	});
	it('scene and play_mode with edit-shaped args stay themselves', () => {
		for (const n of ['scene', 'play_mode']) {
			const r = repairToolCall(n, { updates: [{ uuid: 'a', position: [0, 0, 0] }], uuids: ['a'] });
			expect(r.name).toBe(n);
			expect(r.repaired).toBe(false);
		}
	});
	it('a normal edit-tool repair still works', () => {
		expect(repairToolCall('functions.delete_objects', { uuids: ['a'] }).name).toBe('delete_objects');
		expect(repairToolCall('Cube', { uuids: ['a'] }).name).toBe('delete_objects');
		expect(repairToolCall('x', { objects: [{}] }).name).toBe('create_objects');
	});
});
