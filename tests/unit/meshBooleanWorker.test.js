// @ts-nocheck — fixture geometry built ad hoc (the checkJs rule for test fixtures)
// Plan 99 K7 (worker path): the boolean on PACKED operands (what meshSession.worker.js runs) answers float for
// float what the in-thread boolean answers, reports its steps, and the one-job worker helper speaks the worker's
// protocol (progress, answer, failure, cancel, no Worker).
import { describe, it, expect, afterEach } from 'vitest';
import * as THREE from 'three';
import * as csg from 'three-bvh-csg';
import { booleanGeometry, booleanPacked, packOperand, unpackOperand, BOOLEAN_STEPS } from '$lib/meshBooleanCore.js';
import { runSessionJob, setSessionWorkerFactoryForTest } from '$lib/meshSession.js';

const at = (x, y, z) => new THREE.Matrix4().makeTranslation(x, y, z);
const coloured = () => {
	const g = new THREE.BoxGeometry(1, 1, 1);
	const n = g.getAttribute('position').count;
	const c = new Float32Array(n * 3);
	for (let i = 0; i < n; i++) c.set([i / n, 0.5, 1 - i / n], i * 3);
	g.setAttribute('color', new THREE.BufferAttribute(c, 3));
	return g;
};
const jobOf = (a, ma, b, mb, op) => ({ a: packOperand(a), matrixA: ma.toArray(), b: packOperand(b), matrixB: mb.toArray(), op });

describe('booleanPacked (the worker job)', () => {
	for (const op of ['union', 'subtract', 'intersect']) {
		it(`${op}: the same floats as the in-thread boolean, with sources and colours`, () => {
			const A = at(100, 0, 0);
			const B = at(100.5, 0.25, 0);
			const here = booleanGeometry(csg, coloured(), A, new THREE.SphereGeometry(0.6, 12, 8), B, op);
			const { result, transfer } = booleanPacked(csg, jobOf(coloured(), A, new THREE.SphereGeometry(0.6, 12, 8), B, op));
			const there = unpackOperand(result);
			for (const name of ['position', 'uv', 'color']) {
				expect(Array.from(there.getAttribute(name).array)).toEqual(Array.from(here.getAttribute(name).array));
			}
			expect(Array.from(result.boolean.source)).toEqual(Array.from(here.userData.boolean.source));
			expect(result.boolean.openEdges).toBe(here.userData.boolean.openEdges);
			expect(result.boolean.engine).toBe('built-in');
			expect(transfer).toContain(result.attributes.position.array.buffer);
			expect(new Set(transfer).size).toBe(transfer.length);
		});
	}

	it('an indexed, quantized operand packs to the floats the accessors read', () => {
		const g = new THREE.BoxGeometry(1, 1, 1);
		const q = new Int16Array(g.getAttribute('uv').array.length);
		g.getAttribute('uv').array.forEach((v, i) => (q[i] = Math.round(v * 32767)));
		g.setAttribute('uv', new THREE.BufferAttribute(q, 2, true));
		const packed = packOperand(g);
		expect(packed.index.length).toBe(g.index.count);
		expect(packed.attributes.uv.array).toBeInstanceOf(Float32Array);
		expect(Math.max(...packed.attributes.uv.array)).toBeCloseTo(1, 4);
		expect(packOperand(new THREE.BufferGeometry())).toBe(null);
	});

	it('reports every step once, in order', () => {
		const steps = [];
		booleanPacked(csg, jobOf(new THREE.BoxGeometry(1, 1, 1), at(0, 0, 0), new THREE.BoxGeometry(1, 1, 1), at(0.5, 0, 0), 'subtract'), (d, t) => steps.push([d, t]));
		expect(steps).toEqual(BOOLEAN_STEPS.map((_, i) => [i + 1, BOOLEAN_STEPS.length]));
	});
});

describe('runSessionJob', () => {
	const realWorker = globalThis.Worker;
	afterEach(() => {
		globalThis.Worker = realWorker;
	});
	/** a worker that answers `script(message)` messages in order, on a later tick */
	const fake = (script) => {
		const made = [];
		globalThis.Worker = function () {};
		setSessionWorkerFactoryForTest(() => {
			const w = {
				terminated: false,
				posted: null,
				onmessage: null,
				onerror: null,
				terminate() {
					this.terminated = true;
				},
				postMessage(message) {
					this.posted = message;
					Promise.resolve().then(() => script(message, w));
				}
			};
			made.push(w);
			return w;
		});
		return made;
	};

	it('no Worker here: null (the caller runs in-thread)', async () => {
		globalThis.Worker = undefined;
		expect(await runSessionJob({ type: 'boolean' })).toBe(null);
	});

	it('progress, then the answer; the worker is terminated', async () => {
		const made = fake((m, w) => {
			w.onmessage({ data: { id: m.id, progress: [1, 4] } });
			w.onmessage({ data: { id: m.id, boolean: { ok: 1 } } });
		});
		const seen = [];
		const out = await runSessionJob({ type: 'boolean', job: 7 }, { onProgress: (d, t) => seen.push([d, t]) });
		expect(out.boolean).toEqual({ ok: 1 });
		expect(seen).toEqual([[1, 4]]);
		expect(made[0].posted).toMatchObject({ type: 'boolean', job: 7 });
		expect(made[0].terminated).toBe(true);
	});

	it('a failure the worker caught keeps its mark; a worker that broke has none', async () => {
		fake((m, w) => w.onmessage({ data: { id: m.id, failed: true, error: 'boom' } }));
		expect(await runSessionJob({ type: 'boolean' })).toMatchObject({ failed: true, error: 'boom' });
		fake((m, w) => w.onerror({ message: 'no script' }));
		const out = await runSessionJob({ type: 'boolean' });
		expect(out.error).toBe('no script');
		expect(out.failed).toBeUndefined();
	});

	it('cancel terminates the worker and says so', async () => {
		const made = fake(() => {});
		const stop = new AbortController();
		const pending = runSessionJob({ type: 'boolean' }, { signal: stop.signal });
		stop.abort();
		expect(await pending).toEqual({ cancelled: true });
		expect(made[0].terminated).toBe(true);
		expect(await runSessionJob({ type: 'boolean' }, { signal: stop.signal })).toEqual({ cancelled: true });
	});
});
