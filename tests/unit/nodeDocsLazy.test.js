// The flow node manual is lazy (not in the editor boot): a view shows a loading line until it arrives, never an empty
// tooltip. (describe_node_types awaits ensureNodeDocs: flowTools needs the app runtime, proved by the agent suite.)
import { describe, it, expect } from 'vitest';
import { get } from 'svelte/store';

describe('nodeDocsLazy', () => {
	it('shows the loading line first, then the real line, and never an empty one for a known node', async () => {
		const lazy = await import('../../src/lib/nodeDocsLazy.js');
		expect(get(lazy.nodeDocsReady)).toBe(false);
		expect(lazy.nodeDocIfLoaded('time')).toBe(null);
		expect(lazy.nodeDocOrLoading('time')).toBe(lazy.NODE_DOC_LOADING);
		const { nodeDoc } = await lazy.ensureNodeDocs();
		expect(get(lazy.nodeDocsReady)).toBe(true);
		expect(lazy.nodeDocOrLoading('time')).toBe(nodeDoc('time'));
		expect(nodeDoc('time').length).toBeGreaterThan(20);
		expect(lazy.nodeDocOrLoading('nope-not-a-node')).toBe('');
		expect(lazy.nodeNoteOrLoad('lightning')).toMatch(/At most two flashes a second/);
		expect(lazy.nodeNoteOrLoad('constructor')).toBe('');
		expect(await lazy.ensureNodeDocs()).toBe(await lazy.ensureNodeDocs());
	});
});
