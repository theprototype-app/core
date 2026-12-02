// 107b-int-3 (claude:9 on #688): files find {match regex} runs in a Worker stopped at 500 ms in all, so a pattern that
// backtracks for ever cannot freeze the person's tab; each file is searched in its first 256 KB.
import { describe, it, expect, afterEach, vi } from 'vitest';
import { Worker as NodeWorker } from 'node:worker_threads';
import { findInSources, findWorkerSource, capFindSources, FIND_FILE_CHARS, FIND_TIME_MS, findQueryProblem } from '../../src/lib/ai/filesCore.js';


import { findRun, setFindWorkerForTest } from '../../src/lib/ai/filesFind.js';

/** the browser Worker's shape over node's worker_threads, running the very source the tab builds its blob from */
const nodeFindWorker = () => {
	const shim = "const { parentPort } = require('node:worker_threads'); const self = { postMessage: (d) => parentPort.postMessage(d), set onmessage(f) { parentPort.on('message', (d) => f({ data: d })); } };\n";
	const w = new NodeWorker(shim + findWorkerSource(), { eval: true });
	/** @type {any} */
	const api = { postMessage: (/** @type {any} */ d) => w.postMessage(d), terminate: () => void w.terminate() };
	w.on('message', (d) => api.onmessage?.({ data: d }));
	w.on('error', () => api.onerror?.());
	return { worker: api, done: () => {} };
};

afterEach(() => setFindWorkerForTest(null));

const SOURCES = [{ key: 'a', title: 'a.js', code: 'const hello = 1;\nhello();\n// Hello again' }];

describe('find in a Worker', () => {
	it('the Worker program is self-contained and answers exactly as the matcher does', async () => {
		setFindWorkerForTest(nodeFindWorker);
		const opts = { regex: true, caseSensitive: false, maxMatches: 100 };
		expect(await findRun(SOURCES, 'hel+o', opts)).toEqual(findInSources(SOURCES, 'hel+o', opts));
	});
	it('a known slow pattern (not the nested-repeat shape) is stopped at 500 ms and the tab keeps running', async () => {
		setFindWorkerForTest(nodeFindWorker);
		const slow = '(a|a)*c';
		expect(findQueryProblem(slow, true)).toBe(null); // the static check lets it through: only the time box stops it
		const evil = [{ key: 'e', title: 'evil.txt', code: 'a'.repeat(40) }];
		let ticks = 0;
		const iv = setInterval(() => ticks++, 20);
		const t0 = Date.now();
		const r = await findRun(evil, slow, { regex: true, maxMatches: 100 });
		clearInterval(iv);
		const took = Date.now() - t0;
		expect(r.stopped).toBe(true);
		expect(took).toBeGreaterThanOrEqual(FIND_TIME_MS - 20);
		expect(took).toBeLessThan(FIND_TIME_MS + 1500);
		expect(ticks).toBeGreaterThan(10); // the main thread ran its timer all along
	});
	it('a literal find never needs the Worker', async () => {
		setFindWorkerForTest(() => {
			throw new Error('no worker for a literal');
		});
		expect((await findRun(SOURCES, 'hello', { maxMatches: 100 })).total).toBe(3);
	});
	it('each file is searched in its first 256 KB only, and the answer counts the cut ones', () => {
		const big = { key: 'b', title: 'big.js', code: 'x'.repeat(FIND_FILE_CHARS + 10) + 'needle' };
		const { sources, cut } = capFindSources([big, ...SOURCES]);
		expect(cut).toBe(1);
		expect(sources[0].code.length).toBe(FIND_FILE_CHARS);
		expect(sources[1]).toBe(SOURCES[0]);
		expect(findInSources(sources, 'needle').total).toBe(0);
	});
});
