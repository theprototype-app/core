// What api.sandbox.batch costs for 6000 items, in Node with the app's own engine: starting (the realm, the data and the
// compile), the first call, then 200 calls. It prints; it holds no time (a shared machine has none to hold).
//   npx vitest run tests/unit/sandboxBatchBench.test.js --disable-console-intercept=true
import { it, expect } from 'vitest';
import { loadSandbox, foreignSettled, foreignFrame, foreignSlots, resumeForeign } from '../../src/lib/sandbox/engine.js';
import { Batch } from '../../src/lib/sandbox/batch.js';

const N = 6000;
const column = (/** @type {(i: number) => number} */ f) => Float32Array.from({ length: N }, (_, i) => f(i));
const input = {
	x: column((i) => (i % 20) - 10),
	y: column((i) => Math.floor(i / 400)),
	z: column((i) => Math.floor(i / 20) % 20),
	size: column(() => 1),
	r: column((i) => (i % 7) / 7),
	g: column((i) => (i % 11) / 11),
	b: column((i) => (i % 13) / 13),
	random: column((i) => (i * 0.618034) % 1)
};
const output = { x: 'x', y: 'y', z: 'z', rx: 0, ry: 0, rz: 0, scale: 'size', r: 'r', g: 'g', b: 'b' };
/** @type {Record<string, string>} */
const TEXTS = {
	'one column': 'out.y = y + (1 - progress) * 8;',
	'fly in, turn, grow, colour (6 columns)': `const k = ease(clamp(progress * 2 - random));
out.x = x + Math.sin(index + k * 6) * (1 - k);
out.y = y + (1 - k) * 8;
out.ry = (1 - k) * 6.28;
out.scale = size * k;
out.r = mix(1, r, k);
out.g = mix(1, g, k);`,
	'all ten columns': `const k = smooth(progress * 2 - random);
const a = (1 - k) * 6.28;
out.x = x * Math.cos(a) - z * Math.sin(a);
out.z = x * Math.sin(a) + z * Math.cos(a);
out.y = y + (1 - k) * 8;
out.rx = a;
out.ry = a * 2;
out.rz = 0;
out.scale = size * k;
out.r = mix(1, r, k);
out.g = mix(1, g, k);
out.b = mix(1, b, k);`
};

it('6000 items', async () => {
	await loadSandbox();
	for (const [name, code] of Object.entries(TEXTS)) {
		const batch = new Batch({ code, items: N, input, params: ['progress'], output });
		await foreignSettled();
		const time = (/** @type {number} */ progress) => {
			foreignFrame();
			for (const s of foreignSlots()) resumeForeign(s.key); // the pause for slow code is not what is measured
			const t = performance.now();
			const result = batch.run({ progress });
			return { ms: performance.now() - t, result };
		};
		const start = time(0);
		const first = time(0);
		expect(first.result, batch.reason).not.toBe(null);
		const ms = Array.from({ length: 200 }, (_, i) => time((i + 1) / 200).ms).sort((a, b) => a - b);
		console.log(`${name}: start ${start.ms.toFixed(1)} ms, first call ${first.ms.toFixed(1)} ms, 200 calls: median ${ms[100].toFixed(2)} ms, p95 ${ms[190].toFixed(2)} ms`);
		batch.dispose();
	}
}, 60000);
