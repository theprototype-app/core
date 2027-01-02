import { describe, it, expect } from 'vitest';
import { cspDirectives, frameAncestors, cspText, playOrigin, FRAMED_PATHS } from '../../csp.config.js';
import { originOf } from '../../src/lib/playOrigin.js';

// 69 T3/T4: the policy a build ships, and the knobs a deployment turns.

describe('csp.config', () => {
	it('defaults: strict script-src (no eval, no inline), wasm allowed, open https connect', () => {
		const d = /** @type {Record<string, string[]>} */ (cspDirectives({}));
		expect(d['script-src']).toEqual(['self', 'wasm-unsafe-eval', 'blob:']);
		expect(d['script-src']).not.toContain('unsafe-eval');
		expect(d['script-src']).not.toContain('unsafe-inline');
		expect(d['connect-src']).toEqual(expect.arrayContaining(['self', 'https:', 'wss:']));
		expect(d['object-src']).toEqual(['none']);
		expect(cspText({ 'script-src': d['script-src'] })).toBe("script-src 'self' 'wasm-unsafe-eval' blob:");
	});

	it('the env extends or replaces; the cloud plugin and an insecure peer server are allowed', () => {
		const d = /** @type {Record<string, string[]>} */ (
			cspDirectives({
				VITE_CLOUD_PLUGIN: 'https://cloud.example/plugin.js?v=3',
				VITE_CSP_SCRIPT_SRC: "https://beacon.example 'self'",
				VITE_CSP_CONNECT_SRC: 'self https://api.example',
				VITE_PEER_SECURE: 'false',
				VITE_PEER_HOST: '10.0.0.5', // leakcheck: allow (test vector)
				VITE_PEER_PORT: '9000'
			})
		);
		expect(d['script-src']).toEqual(['self', 'wasm-unsafe-eval', 'blob:', 'https://cloud.example', 'https://beacon.example']);
		expect(d['connect-src']).toEqual(['self', 'https://api.example', 'https://cloud.example']);
		const lan = /** @type {Record<string, string[]>} */ (cspDirectives({ VITE_PEER_SECURE: 'false', VITE_PEER_HOST: '10.0.0.5', VITE_PEER_PORT: '9000' })); // leakcheck: allow (test vector)
		expect(lan['connect-src']).toContain('ws://10.0.0.5:9000'); // leakcheck: allow (test vector)
		expect(cspDirectives({ VITE_CSP: 'off' })).toBeNull();
	});

	it('frame-ancestors: self on the app origin, with or without a play origin (101 F4)', () => {
		expect(frameAncestors({})).toEqual(['self']);
		expect(FRAMED_PATHS).toEqual(['/play', '/play/*', '/discord', '/discord/*']);
		expect(frameAncestors({ VITE_PLAY_ORIGIN: 'https://play.example/x' })).toEqual(['self']);
		expect(playOrigin({ VITE_PLAY_ORIGIN: 'https://play.example/x' })).toBe('https://play.example');
		expect(frameAncestors({ VITE_PLAY_ORIGIN: 'https://play.example', VITE_CSP_FRAME_ANCESTORS: 'https://a.example' })).toEqual(['https://a.example']);
		expect(originOf('javascript:alert(1)')).toBe('');
		expect(originOf('not a url')).toBe('');
	});
});

// lane csp-worklet: an AudioWorklet module loaded as `new URL('./x.worklet.js', import.meta.url)` is inlined by the build
// as a data: URL when it is small, and script-src (self, wasm-unsafe-eval, blob:) refuses data:. Load it from a Blob
// URL of a ?raw import instead (recording/sceneAudio.js, ai/handsFree.js). The built-app proof is e2e csp-build.
describe('worklets under the policy', () => {
	it('no source file hands addModule an import.meta.url URL', async () => {
		const { readdirSync, readFileSync } = await import('node:fs');
		const { join } = await import('node:path');
		/** @type {string[]} */
		const bad = [];
		const walk = (/** @type {string} */ dir) => {
			for (const e of readdirSync(dir, { withFileTypes: true })) {
				const p = join(dir, e.name);
				if (e.isDirectory()) walk(p);
				else if (/\.(js|ts|svelte)$/.test(e.name) && !/\.test\./.test(e.name)) {
					if (/addModule\(\s*new URL\([^)]*import\.meta\.url/.test(readFileSync(p, 'utf8'))) bad.push(p);
				}
			}
		};
		walk('src');
		expect(bad).toEqual([]);
		expect((/** @type {Record<string, string[]>} */ (cspDirectives({})))['script-src']).not.toContain('data:');
	});
});
