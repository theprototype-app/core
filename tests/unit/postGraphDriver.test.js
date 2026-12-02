// @ts-nocheck — scene fixtures built ad hoc (the checkJs rule for test fixtures)
// 107b-int-3 (claude:9's condition on 108-shaders, #695): a post graph the graphics DRIVER refuses leaves the stack on
// EVERY tab that holds it, the receiving ones too. The verdict lands after the effect was adopted, and the chain only
// rebuilds when the stack's SIGNATURE changes (Outline.svelte), so the verdict has to be part of the signature: a poke
// alone rebuilt nothing and the refused program stayed live on the receiver (e2e connector-shaders-108 s9, tab B).
// The GPU is a seam here (shaderSandboxForTest); the e2e row runs the real driver.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { get } from 'svelte/store';

const guard = await import('../../src/lib/shaderCodeGuard.js');
const sg = await import('../../src/lib/shaderGraph.js');
const { postStackSignature, postEffectDef, postStacks } = await import('../../src/lib/scenePost.js');
const pg = await import('../../src/lib/postGraphs.js');

pg.startPostGraphs();

const post = (expression) => ({
	domain: 'post',
	name: 'Peer post',
	nodes: [
		{ id: 'scene', type: 'sceneColor', position: { x: 0, y: 0 }, data: {} },
		{ id: 'g', type: 'glsl', position: { x: 200, y: 0 }, data: { expression, type: 'vec3' } },
		{ id: 'out', type: 'postOutput', position: { x: 400, y: 0 }, data: {} }
	],
	edges: [
		{ id: 'e-scene-g.a', source: 'scene', sourceHandle: 'rgb', target: 'g', targetHandle: 'a' },
		{ id: 'e-g-out.color', source: 'g', sourceHandle: 'out', target: 'out', targetHandle: 'color' }
	]
});

/** what a RECEIVING tab has: the document in the store and an entry naming it (no app, no editor write) */
function receive(key, expression) {
	sg.shaderGraphs.update((map) => ({ ...map, [key]: post(expression) }));
	return [{ id: 'e-' + key, kind: 'graph', params: { graph: key } }];
}

afterEach(() => guard.shaderSandboxForTest.setVerdict(null));

describe('a post graph the driver refuses (the receiving tab)', () => {
	it('changes the stack signature when the verdict lands, so the chain rebuilds without it', async () => {
		let asked = 0;
		guard.shaderSandboxForTest.setVerdict(async () => (asked++, { status: 'error', errors: ["ERROR: 0:1: '*' : wrong operand types"] }));
		const entries = receive('post:driver-bad', 'vec2(a) * vec3(a)');
		const def = postEffectDef('graph');
		const before = postStackSignature(entries);
		let pokes = 0;
		const stop = postStacks.subscribe(() => pokes++);
		// adopted meanwhile, as before the check existed (one frame of it at most)
		expect(def.make(entries[0].params, {})).toBeTruthy();
		await vi.waitFor(() => expect(asked).toBe(1));
		await vi.waitFor(() => expect(pokes).toBeGreaterThan(1));
		stop();
		// THE ROW: Outline rebuilds only on a new signature
		expect(postStackSignature(entries)).not.toBe(before);
		// and the rebuild drops it and says why
		expect(def.make(entries[0].params, {})).toBeNull();
		expect(pg.postGraphsDebug().errors['post:driver-bad']?.[0]).toMatch(/wrong operand types/);
		// stable afterwards: no rebuild loop on a refused graph
		const refused = postStackSignature(entries);
		expect(def.make(entries[0].params, {})).toBeNull();
		expect(postStackSignature(entries)).toBe(refused);
		expect(asked).toBe(1);
	});

	it('a graph the driver takes keeps its signature (no extra rebuild) and is asked once', async () => {
		let asked = 0;
		guard.shaderSandboxForTest.setVerdict(async () => (asked++, { status: 'ok', errors: [] }));
		const entries = receive('post:fine', 'a * 0.5');
		const def = postEffectDef('graph');
		const before = postStackSignature(entries);
		expect(def.make(entries[0].params, {})).toBeTruthy();
		await vi.waitFor(() => expect(asked).toBe(1));
		await new Promise((r) => setTimeout(r, 20));
		expect(postStackSignature(entries)).toBe(before);
		expect(def.make(entries[0].params, {})).toBeTruthy();
		expect(asked).toBe(1);
		expect(get(sg.shaderGraphs)['post:fine']).toBeTruthy();
	});

	it('a fixed document is checked again and comes back', async () => {
		guard.shaderSandboxForTest.setVerdict(async () => ({ status: 'error', errors: ['ERROR: refused'] }));
		const entries = receive('post:fixed', 'vec2(a) * vec3(a.x)');
		const def = postEffectDef('graph');
		const before = postStackSignature(entries);
		def.make(entries[0].params, {});
		await vi.waitFor(() => expect(postStackSignature(entries)).not.toBe(before));
		guard.shaderSandboxForTest.setVerdict(async () => ({ status: 'ok', errors: [] }));
		receive('post:fixed', 'a * 0.25');
		expect(postStackSignature(entries)).not.toBe(before);
		expect(def.make(entries[0].params, {})).toBeTruthy();
		expect(pg.postGraphsDebug().errors['post:fixed'] ?? []).toEqual([]);
	});
});
