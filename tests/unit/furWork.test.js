// @ts-nocheck: plain fixtures
// Who grows the coats: one job for each worker, a clock that starts with the job, and a bad job that takes no other with it.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { cornersOf } from '../../src/lib/fur/furParts.js';
import { weld, weldNormals } from '../../src/lib/fur/coatCore.js';
import { coatByRule } from '../../src/lib/fur/coatRule.js';

let made, W;
beforeEach(async () => {
	vi.useFakeTimers();
	vi.spyOn(console, 'log').mockImplementation(() => {});
	made = [];
	vi.stubGlobal('Worker', class {
		constructor() {
			made.push(this);
			this.posted = [];
			this.gone = false;
		}
		postMessage(m) {
			if (m.job === 'bad') throw new Error('too big to send');
			this.posted.push(m.job);
		}
		terminate() {
			this.gone = true;
		}
	});
	vi.resetModules();
	W = await import('../../src/lib/fur/furWork.js');
});
afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});
const up = (w) => w.onmessage({ data: { up: true } });

describe('the workers that grow coats', () => {
	it('two, with one job each; free again after the answer, gone after a while', async () => {
		const [a, b] = [W.growAway('a', []), W.growAway('b', [])];
		expect([made.length, W.workers()]).toEqual([2, 'busy']);
		made.forEach(up);
		made[0].onmessage({ data: { grown: 1 } });
		expect(await a).toBe(1);
		expect(W.workers()).toBe('free');
		W.growAway('c', []);
		expect(made[0].posted).toEqual(['a', 'c']);
		made[0].onmessage({ data: { grown: 3 } });
		made[1].onmessage({ data: { error: 'no' } });
		expect(await b).toBe(null);
		expect(vi.getTimerCount()).toBe(1); // no clock of a finished job is left
		vi.advanceTimersByTime(16000);
		expect(made.every((w) => w.gone)).toBe(true);
	});
	it('one that hangs is let go, and the other goes on', async () => {
		const [a, b] = [W.growAway('a', []), W.growAway('b', [])];
		made.forEach(up);
		vi.advanceTimersByTime(22000);
		made[1].onmessage({ data: { grown: 2 } });
		expect(await b).toBe(2);
		const c = W.growAway('c', []);
		vi.advanceTimersByTime(9000);
		expect(await a).toBe(null);
		expect([made[0].gone, made[1].gone]).toEqual([true, false]);
		made[1].onmessage({ data: { grown: 3 } });
		expect([await c, W.workers()]).toEqual([3, 'free']);
	});
	it('one asked for just before the crew would go home is finished', async () => {
		const a = W.growAway('a', []);
		up(made[0]);
		made[0].onmessage({ data: { grown: 1 } });
		await a;
		vi.advanceTimersByTime(14000);
		const b = W.growAway('b', []);
		vi.advanceTimersByTime(5000);
		expect(made[0].gone).toBe(false);
		made[0].onmessage({ data: { grown: 2 } });
		expect(await b).toBe(2);
	});
	it('an answer that waits while the page sleeps is read before the clock counts', async () => {
		const a = W.growAway('a', []);
		up(made[0]);
		vi.advanceTimersByTime(30100);
		made[0].onmessage({ data: { grown: 1 } });
		expect(await a).toBe(1);
		vi.advanceTimersByTime(1000);
		expect(made[0].gone).toBe(false);
	});
	it('a job that cannot be sent leaves its worker free', async () => {
		expect(await W.growAway('bad', [])).toBe(null);
		expect(W.workers()).toBe('free');
		W.growAway('a', []);
		expect(made.length).toBe(1);
	});
	it('a worker that never starts is tried once more, then the page does it', async () => {
		const a = W.growAway('a', []);
		made[0].onerror({ message: '' });
		expect([await a, W.workers()]).toEqual([undefined, 'free']);
		const b = W.growAway('b', []);
		made[1].onerror({ message: '' });
		expect([await b, W.workers()]).toEqual([undefined, 'none']);
	});
});
describe('odd meshes', () => {
	it('the corners are as many as the mesh says, of a plain list only', () => {
		const long = new Uint16Array(3000);
		expect(cornersOf({ index: { itemSize: 1, count: 6, array: long } }).length).toBe(6);
		expect(cornersOf({ index: { itemSize: 16, count: 6, array: long } })).toBe(undefined);
		expect(cornersOf({ index: { itemSize: 1, count: 6, array: long, isInterleavedBufferAttribute: true } })).toBe(undefined);
		expect(cornersOf({ index: null })).toBe(null);
	});
	it('points are matched as fast whatever their numbers are, and the same places are one', () => {
		const n = 100000;
		let q = 7;
		const some = () => (q = (q * 16807) % 2147483647) / 2147483647 - 0.5;
		const time = (/** @type {Float32Array} */ p) => {
			const t = process.cpuUsage().user;
			const { id } = weld(p);
			expect(id.length).toBe(n);
			return process.cpuUsage().user - t;
		};
		const plain = Math.max(time(Float32Array.from({ length: n * 3 }, some)), 20000);
		for (const size of [1e18, 1e30, NaN, Infinity]) expect(time(Float32Array.from({ length: n * 3 }, () => some() * size))).toBeLessThan(plain * 8);
		expect([...weld(Float32Array.of(1, 2, 3, -0, 0, 0, 1, 2, 3.000001, 0, -0, NaN)).id]).toEqual([0, 1, 0, 1]);
		expect(weldNormals(new Float32Array(30), new Float32Array(6)).length).toBe(30);
	});
	it('a tail of very many bones is no more work than one of 64', () => {
		const n = 3000;
		const animal = (tail) => {
			const bones = [{ name: 'spine', parent: -1, at: [0, 1, 0] }, { name: 'head', parent: 0, at: [0, 1.2, 1] }];
			for (const [x, z] of [[-0.2, 0.6], [0.2, 0.6], [-0.2, -0.6], [0.2, -0.6]]) bones.push({ name: 'leg', parent: 0, at: [x, 0.9, z] }, { name: 'toe', parent: bones.length, at: [x, 0, z] });
			for (let i = 0; i < tail; i++) bones.push({ name: 'tail' + i, parent: i ? bones.length - 1 : 0, at: [0, 1, -0.8 - i / tail] });
			return { position: Float32Array.from({ length: n * 3 }, (_, i) => Math.sin(i * 1.7)), normal: Float32Array.from({ length: n * 3 }, (_, i) => +(i % 3 === 1)), index: null, bones, skinIndex: Float32Array.from({ length: n * 4 }, (_, i) => (i % 4 ? 0 : 10)), skinWeight: Float32Array.from({ length: n * 4 }, (_, i) => +!(i % 4)) };
		};
		const time = (tail) => {
			const t = process.cpuUsage().user;
			expect(coatByRule(animal(tail))).not.toBe(null);
			return process.cpuUsage().user - t;
		};
		time(64);
		expect(time(1000)).toBeLessThan(Math.max(time(64), 20000) * 4);
	});
});
