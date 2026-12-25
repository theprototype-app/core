// @ts-nocheck
import { afterEach, describe, expect, it, vi } from 'vitest';
import { counterOf, headOf, letterFor, LETTER, LIT } from '../../src/lib/hair/hairCounter.js';
import { POINTS } from '../../src/lib/hair/strandsCore.js';

/** @type {any[]} */
let made = [];
class FakeWorker {
	sent = [];
	gone = false;
	constructor() { made.push(this); }
	postMessage(m, list) { this.sent.push([m, list]); }
	terminate() { this.gone = true; }
}
const fresh = async () => {
	made = [];
	vi.resetModules();
	vi.stubGlobal('Worker', FakeWorker);
	return import('../../src/lib/hair/hairWork.js');
};
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

describe('who counts the hair in the way', () => {
	it('one worker for all heads; it goes when the last has gone, and fifty scenes leave nothing', async () => {
		vi.useFakeTimers();
		const w = await fresh();
		for (let i = 0; i < 50; i++) {
			const heads = [1, 2, 3].map(() => w.toWorker({}, { answer() {}, lost() {} }));
			heads.forEach((h) => h.leave());
			heads[0].leave(); // twice does no harm
		}
		expect(made.length).toBe(1);
		expect(w.hairWork()).toEqual({ up: true, heads: 0, failed: false });
		vi.advanceTimersByTime(6000);
		expect(made[0].gone).toBe(true);
		expect(w.hairWork().up).toBe(false);
	});
	it('both arrays are handed over, and come back to the head that asked, if it is still there', async () => {
		const w = await fresh();
		const answer = vi.fn();
		const [a, b] = [w.toWorker({}, { answer, lost() {} }), w.toWorker({}, { answer: vi.fn(), lost() {} })];
		const [letter, data] = [new Float32Array(4), new Uint16Array(4)];
		a.ask(letter, data, 10);
		const [m, list] = made[0].sent.at(-1);
		expect(list).toEqual([letter.buffer, data.buffer]);
		made[0].onmessage({ data: { id: m.id, letter, data, good: true } });
		expect(answer).toHaveBeenCalledWith(letter, data, true, false);
		a.leave();
		made[0].onmessage({ data: { id: m.id, letter, data, good: true } });
		expect(answer).toHaveBeenCalledTimes(1);
		b.leave();
	});
	it('a worker that breaks, or is silent for long: every head is told, and the page counts from then on', async () => {
		for (const how of ['error', 'silent']) {
			const w = await fresh();
			const lost = vi.fn();
			const heads = [1, 2].map(() => w.toWorker({}, { answer() {}, lost }));
			heads[0].ask(new Float32Array(1), new Uint16Array(1), 100);
			heads[0].late(200);
			expect(lost).not.toHaveBeenCalled();
			if (how === 'error') made[0].onerror({ message: 'no' });
			else heads[0].late(9000);
			expect(lost).toHaveBeenCalledTimes(2);
			expect(made[0].gone).toBe(true);
			expect(w.toWorker({}, { answer() {}, lost })).toBe(null);
		}
	});
	it('a count from a letter: more hairs lie toward the head than away from it, and a hair without a place says so', () => {
		const [some, guides] = [200, 1];
		const lists = { aRoot: new Float32Array(some * 4), aLock: new Float32Array(some * 4), aGuide: new Float32Array(some * 4), aBlend: new Float32Array(some * 3), aRand: new Float32Array(some * 4).fill(0.5), normal: new Float32Array(some * 3) };
		for (let i = 0; i < some; i++) {
			lists.aRoot.set([0.2 * Math.sin(i), 0, 0.2 * Math.cos(i), 0], i * 4);
			lists.normal[i * 3 + 1] = 1;
		}
		const field = { size: 2, min: [9, 9, 9], cell: [1, 1, 1], data: new Float32Array(8) };
		const count = counterOf(headOf({ size: 16, some, n: some, guides, field, lists }));
		const m = letterFor(guides);
		const eye = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
		m.set([0, 0, 0, 1, 0.01, 1, 1, 1, 1, 7]);
		for (let k = 0; k < POINTS; k++) m[LETTER.room + k * 3 + 1] = -k * 0.05;
		m.set([...eye, ...eye], LETTER.room + POINTS * 3);
		const data = new Uint16Array(16 ** 3 * 8);
		expect(count.count(m, data)).toBe(true);
		expect(data.some((v) => v > 0)).toBe(true);
		expect(m[3]).toBeGreaterThan(0); // the box is in the letter
		// its lights: only for the count that is shown, and darker the further from the light
		const [l, two] = [new Float32Array(LIT.size), new Uint16Array(16 ** 3 * 2)];
		l.set([6, 1, 1, 0, 1, 0, 0, 0, 0, 1, 1, 1]);
		expect(count.light(l, two)).toBe(false);
		l[LIT.no] = 7;
		expect(count.light(l, two)).toBe(true);
		expect([...l.slice(LIT.box)]).toEqual([...m.slice(0, 6)]);
		const row = (/** @type {number} */ j) => { let sum = 0; for (let k = 0; k < 16; k++) for (let i = 0; i < 16; i++) sum += two[(i + (j + k * 16) * 16) * 2]; return sum; };
		expect(row(2)).toBeGreaterThan(row(13));
		m[LETTER.room] = NaN;
		expect(count.count(m, data)).toBe(false);
	});
});
