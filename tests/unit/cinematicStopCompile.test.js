// @ts-nocheck
// A failed start of the Cinematic view ends the compile that still runs before the scene is given back (src/lib/cinematic/mainContext.js).
import { describe, it, expect, vi, afterEach } from 'vitest';
import { stopCompile } from '../../src/lib/cinematic/mainContext.js';
import { restoreEnvironment } from '../../src/lib/cinematic/envHandover.js';
import * as THREE from 'three';

afterEach(() => vi.useRealTimers());
/** three's loop: one object after another, resting in between */
function compiler() {
	const seen = [];
	const renderer = { _nodes: { getForRenderAsync: async () => {} } };
	const run = async () => {
		for (let i = 0; i < 50; i++) {
			await renderer._nodes.getForRenderAsync();
			seen.push(i);
			await new Promise((r) => setTimeout(r, 1));
		}
	};
	return { renderer, seen, run };
}

describe('a start that fails while it compiles', () => {
	it('touches nothing more of the scene once it is given back', async () => {
		const { renderer, seen, run } = compiler();
		const compiling = run();
		await new Promise((r) => setTimeout(r, 5));
		await stopCompile(renderer, compiling);
		const n = seen.length;
		expect(n).toBeGreaterThan(0);
		expect(n).toBeLessThan(50);
		await new Promise((r) => setTimeout(r, 20));
		expect(seen.length).toBe(n);
	});
	it('does not wait for ever, nor when nothing compiles', async () => {
		await stopCompile({}, null);
		vi.useFakeTimers();
		const p = stopCompile({}, new Promise(() => {}), 5000);
		await vi.advanceTimersByTimeAsync(5000);
		await p;
	});
});

describe('the sky after the view', () => {
	it('is nothing to upload, also one that was set while the view was on', () => {
		const sky = () => Object.assign(new THREE.WebGLCubeRenderTarget(4).texture, { version: 1 });
		const [was, set] = [sky(), sky()];
		const file = Object.assign(new THREE.DataTexture(new Uint8Array(4), 1, 1), { version: 3 });
		const scene = Object.assign(new THREE.Scene(), { environment: set, background: file });
		restoreEnvironment({}, scene, { environment: was, background: null, eqEnv: null, eqBg: null, kind: 'dropped' });
		expect([was.version, set.version, file.version]).toEqual([0, 0, 3]);
		expect(scene.environment).toBe(set);
	});
});
