// 141.991 — the Cinematic view fails at once when its canvas texture is invalid before the first good frame: the
// matcher, on the messages Dawn sent on macOS SwiftShader (v1.88.0 repro, 1 Dec 2026).
import { describe, it, expect } from 'vitest';
import { badCanvasError } from '../../src/lib/cinematic/cinematicCore.js';

describe('badCanvasError (141.991)', () => {
	it('the two canvas messages of the repro', () => {
		expect(badCanvasError('[Invalid Texture] is invalid due to a previous error.\n - While calling [Invalid Texture].CreateView([TextureViewDescriptor]).\n')).toBe(true);
		expect(badCanvasError('[Invalid TextureView] is invalid due to a previous error.\n - While validating colorAttachments[0].\n - While encoding [CommandEncoder "renderContext_1"].BeginRenderPass')).toBe(true);
	});
	it('not the knock-on submit, a compile error or a lost device', () => {
		expect(badCanvasError('[Invalid CommandBuffer from CommandEncoder "renderContext_1"] is invalid due to a previous error.\n - While calling [Queue].Submit')).toBe(false);
		expect(badCanvasError('Error while parsing WGSL: :12:3 error: unresolved identifier')).toBe(false);
		expect(badCanvasError('A valid external Instance reference no longer exists.')).toBe(false);
		expect(badCanvasError('[Invalid RenderPipeline "x"] is invalid')).toBe(false);
	});
});
