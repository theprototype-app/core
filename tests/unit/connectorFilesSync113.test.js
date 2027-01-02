import { describe, it, expect, vi } from 'vitest';
import { createDispatcher, BRIDGE_SCHEMAS } from '../../src/lib/connector/dispatcher.js';

// 113 rows 1 + 4 through the connector's dispatcher: "20" / "true" run as meant and the answer says coerced; a refused
// text names the accepted form; wait_for_edit {path} goes to the Library file watcher (not the scene), and a cancel stops it.

const READ = { type: 'object', properties: { action: { type: 'string' }, path: { type: 'string' }, from: { type: 'number' } }, required: ['action'] };
const LIST = { type: 'object', properties: { brief: { type: 'boolean' } } };

function dispatch() {
	/** @type {any[]} */ const sent = [];
	/** @type {{tool: string, args: any}[]} */ const ran = [];
	/** @type {any[]} */ const sceneWaits = [];
	/** @type {any[]} */ const fileWaits = [];
	const d = createDispatcher({
		agent: {
			tools: () => [
				{ type: 'function', function: { name: 'files', parameters: READ } },
				{ type: 'function', function: { name: 'list_scene', parameters: LIST } }
			],
			exec: async (/** @type {string} */ tool, /** @type {any} */ args) => {
				ran.push({ tool, args });
				return { ok: true };
			},
			status: () => ({ role: 'editor' }),
			waitForEdit: (/** @type {any} */ ms, /** @type {any} */ opts) => {
				sceneWaits.push({ ms, opts });
				return Promise.resolve({ changed: false, timedOut: true });
			},
			screenshot: async () => null
		},
		send: (t) => sent.push(JSON.parse(t)),
		visible: () => true,
		encodeShot: async () => null,
		waitForFile: (path, ms, onStop) =>
			new Promise((resolve) => {
				const w = { path, ms, stopped: false, wake: (/** @type {any} */ r) => resolve(r) };
				onStop(() => {
					w.stopped = true;
					resolve({ changed: false, cancelled: true });
				});
				fileWaits.push(w);
			})
	});
	return { d, sent, ran, sceneWaits, fileWaits };
}

const frame = (/** @type {string} */ id, /** @type {string} */ tool, /** @type {any} */ args, scope = 'edit') => ({ id, tool, args, scope, timeoutMs: null, connection: 'g_1' });
const answerOf = (/** @type {any[]} */ sent, /** @type {string} */ id) => sent.find((f) => f.id === id);

describe('113 row 1 through the dispatcher', () => {
	it('the owner\'s files read {from: "20"} runs with 20 and answers coerced', async () => {
		const x = dispatch();
		x.d.handle(/** @type {any} */ (frame('c1', 'files', { action: 'read', path: 'Notes/agent-chat.md', from: '20' })));
		await vi.waitFor(() => expect(answerOf(x.sent, 'c1')).toBeTruthy());
		expect(x.ran[0].args).toEqual({ action: 'read', path: 'Notes/agent-chat.md', from: 20 });
		expect(answerOf(x.sent, 'c1')).toMatchObject({ type: 'result', result: { ok: true, coerced: ['from: "20" -> 20'] } });
	});
	it('the owner\'s list_scene {brief: "true"} runs with true; a plain call answers no coerced', async () => {
		const x = dispatch();
		x.d.handle(/** @type {any} */ (frame('c1', 'list_scene', { brief: 'true' }, 'read')));
		x.d.handle(/** @type {any} */ (frame('c2', 'list_scene', { brief: true }, 'read')));
		await vi.waitFor(() => expect(answerOf(x.sent, 'c2')).toBeTruthy());
		expect(x.ran.map((r) => r.args)).toEqual([{ brief: true }, { brief: true }]);
		expect(answerOf(x.sent, 'c1').result.coerced).toEqual(['brief: "true" -> true']);
		expect(answerOf(x.sent, 'c2').result.coerced).toBeUndefined();
	});
	it('"yes" is refused naming true or false, and nothing ran', async () => {
		const x = dispatch();
		x.d.handle(/** @type {any} */ (frame('c1', 'list_scene', { brief: 'yes' })));
		await vi.waitFor(() => expect(answerOf(x.sent, 'c1')).toBeTruthy());
		expect(answerOf(x.sent, 'c1').error.message).toMatch(/args\.brief: expected boolean, got string "yes": write true or false, without quotes/);
		expect(x.ran).toEqual([]);
	});
});

describe('113 row 4: wait_for_edit {path}', () => {
	it('the schema takes path (the agent package lists the same)', () => {
		expect(BRIDGE_SCHEMAS.wait_for_edit.properties.path.type).toBe('string');
	});
	it('a path waits on that file, not the scene, and answers path, version, by', async () => {
		const x = dispatch();
		x.d.handle(/** @type {any} */ (frame('w1', 'wait_for_edit', { path: 'Notes/agent-chat.md', timeout_ms: '5000' })));
		await vi.waitFor(() => expect(x.fileWaits.length).toBe(1));
		expect(x.sceneWaits).toEqual([]);
		expect(x.fileWaits[0]).toMatchObject({ path: 'Notes/agent-chat.md', ms: 5000 });
		x.fileWaits[0].wake({ changed: true, path: 'Notes/agent-chat.md', version: 'abc123abc123', by: 'Claude' });
		await vi.waitFor(() => expect(answerOf(x.sent, 'w1')).toBeTruthy());
		expect(answerOf(x.sent, 'w1')).toMatchObject({ type: 'result', result: { changed: true, path: 'Notes/agent-chat.md', version: 'abc123abc123', by: 'Claude', coerced: ['timeout_ms: "5000" -> 5000'] } });
	});
	it('no path = the scene wait as before', async () => {
		const x = dispatch();
		x.d.handle(/** @type {any} */ (frame('w1', 'wait_for_edit', { timeout_ms: 1000 })));
		await vi.waitFor(() => expect(answerOf(x.sent, 'w1')).toBeTruthy());
		expect(x.sceneWaits.length).toBe(1);
		expect(x.fileWaits).toEqual([]);
	});
	it('a cancel (Disconnect) stops the file watch and answers nothing', async () => {
		const x = dispatch();
		x.d.handle(/** @type {any} */ (frame('w1', 'wait_for_edit', { path: 'Notes/agent-chat.md' })));
		await vi.waitFor(() => expect(x.fileWaits.length).toBe(1));
		x.d.cancelAll();
		expect(x.fileWaits[0].stopped).toBe(true);
		await new Promise((r) => setTimeout(r, 5));
		expect(answerOf(x.sent, 'w1')).toBeUndefined();
	});
	it('a watcher error (no such file) answers failed with its words', async () => {
		const x = dispatch();
		x.d.handle(/** @type {any} */ (frame('w1', 'wait_for_edit', { path: 'Notes/none.md' })));
		await vi.waitFor(() => expect(x.fileWaits.length).toBe(1));
		x.fileWaits[0].wake({ error: 'wait_for_edit path: no file "none.md" in Notes' });
		await vi.waitFor(() => expect(answerOf(x.sent, 'w1')).toBeTruthy());
		expect(answerOf(x.sent, 'w1')).toMatchObject({ type: 'error', error: { code: 'failed' } });
		expect(answerOf(x.sent, 'w1').error.message).toMatch(/no file "none\.md"/);
	});
});
